import { randomUUID } from "node:crypto";
import type { Car, Profile } from "./types";
import { conversationalAct, patchIsEmpty, SOCIAL_ACTS, understand, type Act, type Ask, type Intent, type Patch } from "./understand";
import { applyPatch, distanceText, emptyProfile, fact, kr, signature, summaryLines } from "./profile";
import { changeTarget, nextTopic, questionDetail, questionText, type QuestionDetail } from "./questions";
import { exclusionSummary, presentation, type Card } from "./present";
import { mergeModelPatch, validatePhrase, type PhraseInput } from "./ai";
import { DISPLAY_LIMIT, evaluate } from "./match";
import { buildChecklist, type Checklist } from "./checklist";
import { directorySize, FINDER_URL, GEO_ATTRIBUTION, looksLikePostcode, lookup, nearest, type WorkshopResult } from "./workshops";

export type Phase = "gathering" | "awaiting_approval" | "presenting";
export interface State {
  v: 2; id: string; expiresAt: number; turn: number; phase: Phase; profile: Profile; asking?: Ask;
  /** Cars the customer turned down; never shown again in this conversation. */
  rejected: string[];
  /** Everything shown so far, and the latest shortlist in display order. */
  shown: string[]; lastShown: string[];
  /** Model calls used in this conversation (understanding + wording); capped by MAX_AI_CALLS. */
  aiCalls?: number;
}
export interface Deps {
  inventory: () => Car[];
  toPublic: (car: Car) => Card["listing"];
  notice: string;
  /** Optional model understanding; absent offline. */
  extract?: (message: string, asking: Ask | undefined, profile: Profile) => Promise<Patch>;
  /** Optional model wording of the reply's lead message only; absent offline. */
  phrase?: (input: PhraseInput) => Promise<string>;
}

export const MAX_TURNS = 30;
/** Hard ceiling on model calls per conversation; beyond it the deterministic text and parser are used. */
export const MAX_AI_CALLS = 40;
const TTL_MS = 2 * 60 * 60 * 1000;
export class TurnLimit extends Error {}

export const newState = (now = Date.now()): State => ({v: 2, id: randomUUID(), expiresAt: now + TTL_MS, turn: 0, phase: "gathering",
  profile: emptyProfile(), rejected: [], shown: [], lastShown: []});

interface FollowUp { text: string; options: {label: string; answer: string}[] }
interface Workshops { origin: {label: string; kind: string} | null; results: WorkshopResult[]; distanceNote: string; directoryNote: string; bookingNote: string; finderUrl: string; attribution: string }
interface Reply { message: string; ask?: Ask; quiet?: boolean; summary?: string[]; cards?: Card[]; status?: string; limitations?: string[]; sorting?: {basis: string; text: string}; nextStep?: string;
  followUp?: FollowUp; checklist?: Checklist; workshops?: Workshops }

/** `quiet` keeps the pending question in state for context without asking it again. */
function respond(s: State, deps: Deps, r: Reply) {
  s.asking = r.ask;
  const shown = r.quiet ? undefined : r.ask;
  const question = shown ? questionText(shown) : undefined;
  const detail: QuestionDetail | null = shown ? questionDetail(shown) : null;
  const cards = r.cards ?? [];
  const verified = r.status === "matches";
  return {state: s, response: {
    status: r.status ?? "clarification", message: r.message, questions: question ? [question] : [], questionDetails: detail ? [detail] : [],
    profile: {requirements: s.profile.requirements, answered: s.profile.answered, facts: s.profile.facts},
    matches: verified ? cards : [], candidates: verified ? [] : cards, limitations: r.limitations ?? [],
    inventory: {source: "local_snapshot", totalScanned: deps.inventory().length, complete: true},
    demoNotice: deps.notice, ...(r.summary ? {summary: r.summary} : {}), ...(r.sorting ? {sorting: r.sorting} : {}), ...(r.nextStep ? {nextStep: r.nextStep} : {}),
    ...(r.followUp ? {followUp: r.followUp} : {}), ...(r.checklist ? {checklist: r.checklist} : {}), ...(r.workshops ? {workshops: r.workshops} : {}),
  }};
}

const USE_ACK: Record<string, string> = {commute: "Pendling – då är komfort och en rimlig körkostnad viktigt.", family: "Härligt, då letar vi efter något som fungerar i familjens vardag.",
  short: "Mest korta turer, uppfattat.", mixed: "Blandad körning, uppfattat."};
const CHARGE_ACK: Record<string, string> = {home: "Bra att du kan ladda hemma.", work: "Laddning på jobbet, noterat.", both: "Smidigt att kunna ladda både hemma och på jobbet.",
  unavailable: "Uppfattat, ingen laddmöjlighet – det påverkar vilka bilar som blir enklast i vardagen."};

/** A short, warm acknowledgment of what the customer just told us. */
function acknowledge(before: Profile, after: Profile, intent: Intent): string {
  const out: string[] = [];
  const added = (field: string) => fact(after, field) !== undefined && fact(after, field) !== fact(before, field);
  if (added("driving_pattern")) out.push(USE_ACK[fact(after, "driving_pattern")!] ?? "");
  if (added("children")) out.push(fact(after, "children") === "0" ? "Inga barn, noterat."
    : `${fact(after, "children") === "1" ? "Ett barn" : `${fact(after, "children")} barn`} – då blir utrymmet viktigt.`);
  const seats = after.requirements.find(r => r.field === "min_seats");
  if (seats && JSON.stringify(seats) !== JSON.stringify(before.requirements.find(r => r.field === "min_seats")))
    out.push(seats.priority === "essential" ? `Noterat: minst ${seats.values[0]} sittplatser är ett krav.` : `Noterat: minst ${seats.values[0]} sittplatser som önskemål.`);
  if (added("passengers")) out.push(`Plats för ${fact(after, "passengers")} personer, noterat.`);
  if (added("daily_distance_km")) out.push(`Cirka ${distanceText(Number(fact(after, "daily_distance_km")))} om dagen, uppfattat.`);
  if (added("home_charging")) out.push(CHARGE_ACK[fact(after, "home_charging")!] ?? "");
  const budget = after.requirements.find(r => r.field === "max_price_sek");
  if (budget && budget.values[0] !== before.requirements.find(r => r.field === "max_price_sek")?.values[0]) out.push(`Bra, då håller vi oss inom ${kr(Number(budget.values[0]))}.`);
  const NOTED: Record<string, (v: string[]) => string> = {transmission: v => v[0] === "automatic" ? "Automat" : "Manuell växellåda",
    fuel_type: () => "Drivmedel", towbar_fitted: v => v[0] === "true" ? "Dragkrok" : "Utan dragkrok", drivetrain: () => "Fyrhjulsdrift", min_year: v => `Årsmodell ${v[0]} eller nyare`, body_type: () => "Kaross", max_mileage_km: () => "Högsta mätarställning"};
  for (const r of after.requirements) {
    const old = before.requirements.find(x => x.field === r.field && x.priority === r.priority);
    if (NOTED[r.field] && JSON.stringify(old?.values) !== JSON.stringify(r.values)) out.push(`${NOTED[r.field](r.values)}, noterat.`);
  }
  if (after.budgetMode === "unrestricted" && before.budgetMode !== "unrestricted") out.push("Inget budgettak, noterat.");
  if (!out.length && intent.declined) out.push("Inga problem, det kan vi lämna öppet.");
  return out.filter(Boolean).slice(0, 2).join(" ");
}

function guidance(p: Profile): string {
  const tips: string[] = [];
  const charging = fact(p, "home_charging");
  if (charging && charging !== "unavailable") tips.push("Kan du ladda regelbundet blir en laddhybrid eller elbil ofta billig att köra i vardagen.");
  if (charging === "unavailable") tips.push("Utan laddmöjlighet är bensin, diesel eller vanlig hybrid oftast smidigast.");
  if (Number(fact(p, "children") ?? 0) > 0) tips.push("Med barnstolar är det klokt att provsitta bilen med stolarna innan du bestämmer dig.");
  if (!tips.length) tips.push("Fundera på vad som är ett måste och vad som bara vore trevligt – då kan jag sortera bättre.");
  return tips.slice(0, 2).join(" ");
}

function approval(s: State, deps: Deps, lead: string) {
  s.phase = "awaiting_approval";
  const lines = summaryLines(s.profile);
  return respond(s, deps, {message: `${lead ? `${lead} ` : ""}${lines.length ? "Så här har jag uppfattat det:" : "Jag vet inte så mycket om dina behov än, men jag kan visa lagret sorterat efter pris."}`,
    summary: lines.length ? lines : undefined, ask: {key: "approval"}});
}

function present(s: State, deps: Deps, hidden: string[], lead = "") {
  const inventory = deps.inventory();
  const {result, cards, limitations} = presentation(s.profile, inventory, hidden, deps.toPublic);
  if (!cards.length) {
    s.phase = "gathering";
    const why = exclusionSummary(result.excluded);
    const anyRejected = result.excluded.some(x => x.reasons.includes("rejected"));
    const text = !why ? "Jag hittar inga fler bilar med dina nuvarande krav när de bortvalda räknas bort."
      : `Jag hittar ingen${anyRejected ? " ny" : ""} bil i lagret som klarar alla dina krav. Det som stoppar flest är ${why}.${anyRejected ? " De bilar du har valt bort visas inte igen." : ""}`;
    return respond(s, deps, {status: "no_matches", ask: {key: "change"}, message: `${lead ? `${lead} ` : ""}${text}`});
  }
  const ids = cards.map(c => c.listing.id);
  s.phase = "presenting";
  s.shown = [...new Set([...s.shown, ...ids])];
  s.lastShown = ids;
  const verified = cards.every(c => !c.unverifiedRequirements.length);
  const total = result.ranked.length;
  const count = `${cards.length} ${cards.length === 1 ? "bil" : "bilar"}`;
  const scope = total > cards.length ? ` ${total} av ${inventory.length} bilar i lagret klarar dina krav; jag visar de ${cards.length} första.` : "";
  const message = `${lead ? `${lead} ` : ""}Här är ${count} som klarar dina krav enligt annonserna.${scope}${verified ? "" : " Det som inte går att bekräfta i annonsen har jag markerat på varje bil."}`;
  return respond(s, deps, {status: verified ? "matches" : "needs_verification", message, cards, limitations,
    sorting: result.sortedBy === "price_ascending" ? {basis: "price_ascending", text: "Sorterat efter pris, lägst först."}
      : {basis: "verified_preferences_then_price", text: "Sorterat efter hur många av dina önskemål som uppfylls, därefter pris."},
    nextStep: "Säg till om något inte känns rätt, så letar jag vidare – du kan också be om fler alternativ.", followUp: OFFER});
}

/* ---------- Optional "Nästa steg inför köpet": never part of matching, never required ---------- */

const OFFER: FollowUp = {text: "Vill du ha en checklista inför visningen eller hjälp att hitta en verkstad nära dig?",
  options: [{label: "Visa checklista", answer: "Visa checklista"}, {label: "Hitta verkstad", answer: "Hitta verkstad"}, {label: "Inte nu", answer: "Inte nu"}]};
const AFTER_CHECKLIST: FollowUp = {text: "Vill du ha hjälp att hitta en verkstad nära dig som kan titta på bilen?",
  options: [{label: "Hitta verkstad", answer: "Hitta verkstad"}, {label: "Inte nu", answer: "Inte nu"}]};
const SKIP = /^\s*(?:inte nu|nej tack|hoppa över|avbryt|det behövs inte|nej)(?![\p{L}])/iu;

const WIDER_AREA = "Det exakta postnumret finns inte i vårt underlag, så avstånden räknas från det större postnummerområdet.";

function workshopPanel(origin: Workshops["origin"], results: WorkshopResult[]): Workshops {
  const from = origin?.kind === "area" ? "områdets ungefärliga mittpunkt" : origin?.kind === "prefix"
    ? "det större postnummerområdets ungefärliga mittpunkt" : "postnummerområdets ungefärliga mittpunkt";
  return {origin, results, finderUrl: FINDER_URL, attribution: GEO_ATTRIBUTION,
    distanceNote: `${origin?.kind === "prefix" ? `${WIDER_AREA} ` : ""}Avstånden är fågelvägen från ${from} – inte körsträcka.`,
    directoryNote: `Bilvals lilla urval innehåller ${directorySize()} Mekonomen-verkstäder i Stockholmsområdet, kontrollerade mot Mekonomens webbplats 28 oktober 2026.`,
    bookingNote: "Knapparna öppnar verkstadens egen bokning eller webbsida. Bilval bokar ingenting åt dig."};
}

function shownCars(s: State, deps: Deps): Car[] {
  const all = deps.inventory();
  return s.lastShown.map(id => all.find(c => c.id === id)).filter((c): c is Car => !!c);
}

function pickCar(message: string, cars: Car[]): Car | undefined {
  const position = /(?:bil|nummer|nr\.?|alternativ|förslag)?\s*(\d)(?!\d)/iu.exec(message);
  if (position && cars[Number(position[1]) - 1]) return cars[Number(position[1]) - 1];
  const t = message.toLocaleLowerCase("sv-SE");
  const named = cars.filter(c => t.includes(c.model.toLocaleLowerCase("sv-SE")));
  return named.length === 1 ? named[0] : undefined;
}

function checklistReply(s: State, deps: Deps, car: Car) {
  return respond(s, deps, {status: "next_steps", message: `Här är en checklista inför visningen av ${car.make} ${car.model}. Ta gärna med den när du tittar på bilen.`,
    checklist: buildChecklist(car, s.profile), followUp: AFTER_CHECKLIST});
}

function workshopReply(s: State, deps: Deps, text: string) {
  const found = lookup(text);
  if (found.status === "found") {
    const results = nearest(found.origin);
    const wider = found.origin.kind === "prefix" ? ` ${WIDER_AREA}` : "";
    return respond(s, deps, {status: "next_steps", message: `Här är de närmaste verkstäderna i vårt urval, räknat från ${found.origin.label}.${wider}`,
      workshops: workshopPanel({label: found.origin.label, kind: found.origin.kind}, results)});
  }
  const why = found.reason === "invalid_postcode" ? "Det ser inte ut som ett svenskt postnummer. Skriv fem siffror, till exempel 114 35, eller ett område som Solna."
    : found.reason === "outside_area" ? "Jag hittar inte det postnumret i mitt underlag, som bara täcker Stockholmsområdet. Skriv gärna ett område, till exempel Solna eller Nacka – eller använd Mekonomens egen verkstadssökare."
    : "Jag känner inte igen det området. Prova ett postnummer eller en ort som Solna eller Nacka – eller använd Mekonomens egen verkstadssökare.";
  return respond(s, deps, {status: "next_steps", message: why, ask: {key: "workshop_location"}, workshops: workshopPanel(null, [])});
}

const skipReply = (s: State, deps: Deps) => respond(s, deps, {status: "next_steps",
  message: "Inga problem. Säg till om du vill ha en checklista eller hjälp att hitta en verkstad senare – eller om du vill se fler bilar."});

/** Handles only next-step answers; returns undefined so anything else continues through the normal flow. */
function nextSteps(message: string, s: State, deps: Deps, understood: boolean, carriesChange: boolean) {
  const asking = s.asking?.key;
  const skipping = SKIP.test(message) && !carriesChange;
  if (asking === "workshop_location") {
    if (skipping) return skipReply(s, deps);
    if (lookup(message).status === "found" || looksLikePostcode(message) || !understood) return workshopReply(s, deps, message);
    return undefined;
  }
  if (asking === "checklist_car") {
    if (skipping) return skipReply(s, deps);
    const car = pickCar(message, shownCars(s, deps));
    if (car) return checklistReply(s, deps, car);
    if (!understood) return respond(s, deps, {status: "next_steps", message: "Välj gärna en av bilarna i listan.", ask: s.asking});
    return undefined;
  }
  if (s.phase !== "presenting" || asking) return undefined;
  if (/checklista/iu.test(message)) {
    const cars = shownCars(s, deps);
    if (!cars.length) return undefined;
    const chosen = cars.length === 1 ? cars[0] : pickCar(message.replace(/checklista/iu, ""), cars);
    if (chosen) return checklistReply(s, deps, chosen);
    return respond(s, deps, {status: "next_steps", message: "Gärna!", ask: {key: "checklist_car",
      choices: cars.map((c, i) => ({label: `${i + 1}. ${c.make} ${c.model}${c.year !== null ? ` ${c.year}` : ""}`.slice(0, 40), answer: `Checklista för bil ${i + 1}`}))}});
  }
  if (/verkstad/iu.test(message)) {
    const inline = message.replace(/hitta|verkstad(?:en)?|nära|mig|en|vid|i/giu, " ").trim();
    if (inline && lookup(inline).status === "found") return workshopReply(s, deps, inline);
    return respond(s, deps, {status: "next_steps", message: "Absolut. Du behöver inte dela din adress – ett postnummer eller ett område räcker.", ask: {key: "workshop_location"}});
  }
  if (skipping && message.trim().length <= 20) return skipReply(s, deps);
  return undefined;
}

/* ---------- Conversation outside the assessment: answered, never used to change the profile ---------- */

/** The question to come back to after a social turn: the pending one, else whatever the phase needs. */
function resume(s: State, previous: Ask | undefined, start = false): Ask | undefined {
  if (previous && !["checklist_car", "workshop_location", "problem"].includes(previous.key)) return previous;
  if (s.phase === "awaiting_approval") return {key: "approval"};
  if (s.phase === "gathering" && (start || s.turn > 1)) return nextTopic(s.profile);
}

/** Answers "why that car?" from the shown cards' own snapshot facts; never claims a search that did not happen. */
function explainChoice(message: string, s: State, deps: Deps): string {
  const cars = shownCars(s, deps);
  if (!cars.length) return "Jag har inte föreslagit någon bil än. Det gör jag först när jag vet lite om dina behov och du har sagt ja till en sammanfattning.";
  const car = cars.length === 1 ? cars[0] : pickCar(message, cars);
  if (!car) return "Jag visade bilar som klarar dina krav enligt annonserna, sorterade efter hur väl de passar dina önskemål och därefter pris. Säg vilken bil du undrar över, så förklarar jag den.";
  const card = presentation(s.profile, [car], [], deps.toPublic).cards[0];
  const name = `${car.make} ${car.model}`;
  return card ? `Jag föreslog ${name} för att den klarar dina krav enligt annonsen. ${card.explanation}`
    : `${name} klarar inte längre alla dina nuvarande krav, så den skulle inte komma med i ett nytt urval.`;
}

function social(act: Act, message: string, s: State, deps: Deps, previous: Ask | undefined) {
  const ask = resume(s, previous, act === "greeting");
  const withAsk = (text: string) => respond(s, deps, {message: text, ask, summary: ask?.key === "approval" ? summaryLines(s.profile) : undefined});
  switch (act) {
    // Calm and brief, no counter-question. The pending question stays in state (an approval never does).
    case "insult": return respond(s, deps, {message: "Jag förstår att du är irriterad. Jag finns kvar här om du vill fortsätta.",
      ask: previous?.key === "approval" ? undefined : previous, quiet: true});
    case "frustration": return respond(s, deps, {message: "Förlåt att det inte blev som du ville.", ask: {key: "problem"}});
    case "greeting": return withAsk(s.turn === 1 ? "Hej! Jag hjälper dig gärna att hitta en bil." : "Hej igen!");
    case "about_bilval": return withAsk(`Jag är Bilvals digitala bilrådgivare. Jag ställer några frågor om dina behov, sammanfattar dem och visar förslag ur ett lager med ${deps.inventory().length} bilar först när du har sagt ja. Jag bokar ingenting åt dig.`);
    case "explain": return withAsk(explainChoice(message, s, deps));
    default: return withAsk("Där kan jag tyvärr inte hjälpa till – jag hjälper dig att hitta en bil hos Bilval.");
  }
}

const FEEDBACK_NEXT: Record<string, Ask["key"]> = {price: "budget", gearbox: "gearbox", age: "min_year", size: "space", other: "feedback_text"};
const MAKES: Record<string, string> = {vw: "volkswagen", citroen: "citroën"};

/** Model help only for free text the deterministic layer may not cover; never for exact chip answers. */
/**
 * When the model may help understand a turn. Not by message length: a short informal correction
 * ("ingen barn") matters as much as a long one, including while awaiting approval. The model is asked
 * whenever the deterministic layer did not understand the message, and for longer free text that may
 * say more than the parser recognised. Never for exact chip answers, plain approvals, or the pick-one
 * clarification and next-step questions, which are answered exactly. Approval is a complete phrase
 * (see isApproval), so a message that merely starts with yes is interpreted like any other.
 */
function wantsModel(message: string, asking: Ask | undefined, parsed: ReturnType<typeof understand>): boolean {
  if (["seat_priority", "driving_unit", "feedback", "checklist_car", "workshop_location"].includes(asking?.key ?? "")) return false;
  if (parsed.intent.approve || parsed.intent.restart) return false;
  const offered = asking ? questionDetail(asking)?.groups.flatMap(g => g.options.flatMap(o => [o.label, o.answer ?? ""])) ?? [] : [];
  const said = message.trim().toLocaleLowerCase("sv-SE");
  if (offered.some(o => o && o.trim().toLocaleLowerCase("sv-SE") === said)) return false;
  return !parsed.understood || said.split(/\s+/).length >= 6;
}

/**
 * One turn. All decisions (understanding of chips, filtering, ranking, approval, next steps) happen
 * deterministically in decide(); the model may afterwards only reword the lead message, and only
 * if the rewrite adds nothing. Next-step replies (checklist, workshops) are never sent to the model.
 */
export async function runTurn(message: string, previous: State, deps: Deps) {
  const turn: {act?: Act} = {};
  const out = await decide(message, previous, deps, turn);
  const r = out.response;
  if (!deps.phrase || r.status === "next_steps" || !r.message || (out.state.aiCalls ?? 0) >= MAX_AI_CALLS) return out;
  out.state.aiCalls = (out.state.aiCalls ?? 0) + 1;
  try {
    const names = [...new Set(deps.inventory().flatMap(c => [c.make, c.model]))];
    const searched = ["matches", "needs_verification", "no_matches"].includes(r.status);
    const better = validatePhrase(r.message, await deps.phrase({customer: message, draft: r.message, nextQuestion: r.questions[0] ?? null, act: turn.act}), names, searched);
    if (better) r.message = better;
  } catch { /* the deterministic wording stays */ }
  return out;
}

async function decide(message: string, previous: State, deps: Deps, turn: {act?: Act}) {
  if (previous.turn >= MAX_TURNS) throw new TurnLimit();
  let s: State = {...structuredClone(previous), turn: previous.turn + 1};
  const parsed = understand(message, s.asking);
  const {intent} = parsed;
  if (intent.restart) {
    s = {...newState(), id: s.id, expiresAt: s.expiresAt, turn: s.turn};
    return respond(s, deps, {message: "Absolut, vi börjar om från början.", ask: nextTopic(s.profile)});
  }
  // Optional next steps after a shortlist: handled before any requirement parsing, so a
  // postcode or a checklist request never changes the profile or reaches the model.
  const step = nextSteps(message, s, deps, parsed.understood, !patchIsEmpty(parsed.patch));
  if (step) return step;
  if (s.asking?.key === "checklist_car" || s.asking?.key === "workshop_location") s.asking = undefined;
  let patch = parsed.patch;
  if (deps.extract && wantsModel(message, s.asking, parsed) && (s.aiCalls ?? 0) < MAX_AI_CALLS) {
    s.aiCalls = (s.aiCalls ?? 0) + 1;
    try { patch = mergeModelPatch(patch, await deps.extract(message, s.asking, s.profile)); }
    catch (error) { if (!parsed.understood) throw error; } // Understood answers never depend on the model.
  }
  const before = s.profile;
  s.profile = applyPatch(before, patch);
  const changed = signature(before) !== signature(s.profile);
  const understood = parsed.understood || changed;
  const asking = s.asking;

  // What the message does. Live, the model decides; offline, a structural fallback. A social message
  // that carries no new needs is answered in its own right: the profile, coverage and approval stay as they were.
  const act = turn.act = patch.act ?? conversationalAct(message);
  const steering = intent.approve || intent.showNow || intent.more || intent.change || intent.dissatisfied
    || intent.rejectPositions.length > 0 || intent.rejectMakes.length > 0 || !!intent.feedback;
  if (act && SOCIAL_ACTS.includes(act) && !changed && !patch.clarify && !(act === "frustration" && steering)) {
    s.profile = before;
    return social(act, message, s, deps, asking);
  }
  if (act === "correction" && !changed && !patch.clarify && !steering) { s.profile = before; return respond(s, deps, {message: "Självklart, vi rättar det.", ask: {key: "change"}}); }
  if (asking?.key === "problem" && !changed && !patch.clarify && !steering) {
    s.profile = before;
    const ask = resume(s, undefined);
    return respond(s, deps, {message: "Tack för att du berättar, det tar jag med mig.", ask, summary: ask?.key === "approval" ? summaryLines(s.profile) : undefined});
  }
  // Mixed messages: the requirement is processed as usual, and the frustration is acknowledged.
  const ack = [act === "frustration" && changed ? "Förlåt för det." : "", acknowledge(before, s.profile, intent)].filter(Boolean).join(" ");

  // Feedback after a shortlist: learn what was wrong before searching again.
  if (asking?.key === "feedback") {
    const next = intent.feedback ? FEEDBACK_NEXT[intent.feedback] : undefined;
    if (next) { s.phase = "gathering"; return respond(s, deps, {message: "Tack, det hjälper mig att träffa rätt.", ask: {key: next}}); }
    if (!changed) return respond(s, deps, {message: "Välj gärna det som stämmer bäst, eller skriv med egna ord.", ask: {key: "feedback"}});
  }
  if (asking?.key === "feedback_text" && !changed)
    return approval(s, deps, "Tack, det noterar jag. Det går inte att filtrera på i annonserna, men de bilar du inte gillade är bortplockade.");

  if (s.phase === "presenting" && (!asking || asking.key === "problem") && !changed) {
    const positions = intent.rejectPositions.map(n => s.lastShown[n - 1]).filter(Boolean);
    const makes = intent.rejectMakes.map(m => MAKES[m.toLowerCase()] ?? m.toLowerCase());
    const byMake = deps.inventory().filter(c => s.lastShown.includes(c.id) && makes.includes(c.make.toLowerCase())).map(c => c.id);
    if (positions.length || byMake.length) {
      s.rejected = [...new Set([...s.rejected, ...positions, ...byMake])];
      return present(s, deps, s.rejected, "Jag har plockat bort den bilen.".replace("den bilen", positions.length + byMake.length > 1 ? "de bilarna" : "den bilen"));
    }
    if (intent.dissatisfied) {
      s.rejected = [...new Set([...s.rejected, ...s.lastShown])];
      return respond(s, deps, {message: "Tråkigt att de inte kändes rätt – jag plockar bort dem, så kommer de inte tillbaka.", ask: {key: "feedback"}});
    }
    if (intent.more) return present(s, deps, [...s.rejected, ...s.shown], "Här kommer fler alternativ.");
  }

  // The single gate for new results: a complete approval phrase answering the approval question
  // of the current, unchanged summary. Neither the model's act nor anything else can open it.
  if (s.phase === "awaiting_approval" && asking?.key === "approval" && intent.approve && !changed && !patch.clarify) return present(s, deps, s.rejected);
  if (patch.clarify) { s.phase = "gathering"; return respond(s, deps, {message: ack, ask: patch.clarify}); }
  // "Ja, ändra budgeten först" goes straight to what should change; it never approves.
  if ((asking?.key === "change" || intent.change) && !changed) {
    const target = changeTarget(message);
    if (target) { s.phase = "gathering"; if (target === "space") s.profile.answered = s.profile.answered.filter(t => t !== "space"); return respond(s, deps, {message: "Självklart.", ask: {key: target}}); }
  }
  if (intent.change && !changed) return respond(s, deps, {message: "Självklart, vi justerar.", ask: {key: "change"}});
  if (intent.help && s.phase === "awaiting_approval") return respond(s, deps, {message: guidance(s.profile), ask: {key: "approval"}, summary: summaryLines(s.profile)});
  // A changed profile always needs a fresh summary and approval before new cars are shown.
  if ((s.phase === "presenting" || s.phase === "awaiting_approval") && changed) return approval(s, deps, ack ? `${ack} Då uppdaterar jag sökningen.` : "Då uppdaterar jag sökningen.");
  if (intent.showNow || intent.more) return approval(s, deps, ack);
  if (["gearbox", "min_year", "budget", "space"].includes(asking?.key ?? "") && s.phase === "gathering" && changed && s.rejected.length) return approval(s, deps, ack);

  const next = nextTopic(s.profile);
  if (!understood) {
    // Nothing recognised: say so honestly. Never invent buying intent or start the questionnaire uninvited.
    if (asking?.key === "approval" || !asking && s.phase === "awaiting_approval") return respond(s, deps, {message: "Säg gärna ja om jag ska ta fram förslag, eller berätta vad du vill ändra.", ask: {key: "approval"}, summary: summaryLines(s.profile)});
    if (asking && asking.key !== "problem") return respond(s, deps, {message: "Förlåt, det där förstod jag inte riktigt.", ask: asking});
    return respond(s, deps, {message: "Jag är inte säker på att jag förstod. Jag hjälper dig att hitta en bil – berätta gärna vad du behöver, eller fråga om förslagen."});
  }
  if (next && s.phase === "gathering") return respond(s, deps, {message: ack || (s.turn === 1 ? "Hej! Vad roligt att du letar bil." : "Tack!"), ask: next});
  return approval(s, deps, ack);
}

/** For tests and diagnostics: the full eligibility outcome behind a profile. */
export function eligibility(profile: Profile, inventory: Car[], rejected: string[] = []) {
  const r = evaluate(profile, inventory, rejected);
  return {eligible: r.ranked.map(e => e.car.source_listing_id), shown: r.shown.map(e => e.car.source_listing_id), limit: DISPLAY_LIMIT,
    excluded: Object.fromEntries(r.excluded.map(x => [x.car.source_listing_id, x.reasons]))};
}
