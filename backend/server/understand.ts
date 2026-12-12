import type { Fact, Field, Priority, Requirement, Topic } from "./types";

/**
 * Deterministic Swedish understanding of one customer turn.
 * Chip answers and common phrasings are read exactly, in the context of the
 * question being answered. Anything not understood here is left untouched;
 * the optional model layer may only add facts quoted from the message.
 */

export type AskKey = "use" | "space" | "driving" | "driving_unit" | "charging" | "budget" | "seat_priority"
  | "approval" | "change" | "feedback" | "feedback_text" | "gearbox" | "min_year" | "checklist_car" | "workshop_location" | "problem";
/** `choices` carries the shown cars for checklist_car; never a postcode or other personal detail. */
export interface Ask { key: AskKey; n?: number; choices?: {label: string; answer: string}[] }

export interface Patch {
  /** Each entry replaces any earlier requirement on the same field. */
  requirements: Requirement[];
  clear: Field[];
  facts: Fact[];
  answered: Topic[];
  unrestrictedBudget?: boolean;
  /** One clarification the customer must answer before we continue. */
  clarify?: Ask;
  /** What kind of turn this is, when known. Only ever steers the reply, never the profile. */
  act?: Act;
}

/**
 * What a message does. "car" covers needs, answers and requests about cars. The social acts are
 * answered in their own right and never change the profile, coverage or approval.
 */
export type Act = "car" | "correction" | "greeting" | "frustration" | "insult" | "about_bilval" | "explain" | "off_topic";
export const SOCIAL_ACTS: readonly Act[] = ["greeting", "frustration", "insult", "about_bilval", "explain", "off_topic"];

export interface Intent {
  approve: boolean; showNow: boolean; more: boolean; dissatisfied: boolean; change: boolean; help: boolean;
  declined: boolean; restart: boolean; rejectPositions: number[]; rejectMakes: string[]; feedback?: string;
}

export const emptyPatch = (): Patch => ({requirements: [], clear: [], facts: [], answered: []});
export const patchIsEmpty = (p: Patch) => !p.requirements.length && !p.clear.length && !p.facts.length && !p.answered.length && !p.unrestrictedBudget && !p.clarify;

const L = "\\p{L}\\p{N}";
const word = (pattern: string, flags = "iu") => new RegExp(`(?<![${L}])(?:${pattern})(?![${L}])`, flags);
const NUMBER_WORDS: Record<string, number> = {en: 1, ett: 1, två: 2, tre: 3, fyra: 4, fyr: 4, fem: 5, sex: 6, sju: 7, åtta: 8, nio: 9, tio: 10};
const COUNT = "\\d{1,2}|en|ett|två|tre|fyra|fem|sex|sju|åtta|nio|tio";
const count = (token: string) => /^\d+$/.test(token) ? Number(token) : NUMBER_WORDS[token.toLocaleLowerCase("sv-SE")];
const lower = (s: string) => s.toLocaleLowerCase("sv-SE");

/** Strip quoted text: quoted examples are never instructions. */
export const direct = (message: string) => message.replace(/"[^"]*"|“[^”]*”|”[^”]*”|«[^»]*»|'[^'\n]*'/gu, " ");

/** The clause around a mention, and the part of it since the last "och". */
function scope(text: string, start: number, end: number) {
  const before = text.slice(0, start).split(/[,;.!?]|\bmen\b/iu).at(-1) ?? "";
  const after = text.slice(end).split(/[,;.!?]|\bmen\b/iu)[0];
  const localBefore = before.split(/\boch\b/iu).at(-1) ?? "";
  return {clause: before + text.slice(start, end) + after, localBefore, local: localBefore + text.slice(start, end) + (after.split(/\boch\b/iu)[0])};
}

const SOFT = word("helst|gärna|föredrar|önskemål|önskvärt|om möjligt|bonus|plus|(?:vore|skulle vara) (?:bra|trevligt|skönt|en fördel)|inget krav|inte nödvändigt|inte ett måste");
const HEDGE = word("kanske|eventuellt|möjligen|typ|ungefär|cirka|ca|runt|osäker|funderar|vet inte");
const NEGATED = word("inte|ingen|inga|inget|utan|aldrig|exempel|citat|om jag|nuvarande|idag|i dag|gamla|har (?:en|ett|vår|min)|äger|kör (?:en|ett)");

type Strength = Priority | "ambiguous" | "negated";
function strength(text: string, start: number, end: number): Strength {
  const s = scope(text, start, end);
  if (NEGATED.test(s.localBefore)) return "negated";
  if (SOFT.test(s.local)) return "preference";
  if (SOFT.test(s.clause) || HEDGE.test(s.clause)) return "ambiguous";
  return "essential";
}

function seats(text: string, patch: Patch) {
  const pattern = new RegExp(`(?<![${L}])(?:(\\d{1,2})\\s*-?\\s*|(två|tre|fyra|fyr|fem|sex|sju|åtta|nio|tio)[\\s-]?)(?:säten|sittplatser|platser|sitsi?g\\p{L}*|sitsare|sits|seaters?|seats?)(?![\\p{L}])`, "giu");
  const found: {n: number; s: Strength}[] = [];
  for (const m of text.matchAll(pattern)) {
    const n = Number(m[1] ?? NUMBER_WORDS[lower(m[2])]);
    const start = m.index!, s = scope(text, start, start + m[0].length);
    const alternatives = /^\s*eller\s+(?:\d|fler|färre|två|tre|fyra|fem|sex|sju|åtta)/iu.test(text.slice(start + m[0].length))
      || /(?:\d|två|tre|fyra|fem|sex|sju|åtta)\s*(?:eller|-|–)\s*$/iu.test(s.localBefore);
    const st = strength(text, start, start + m[0].length);
    if (n >= 1 && n <= 30) found.push({n, s: alternatives && st !== "negated" ? "ambiguous" : st});
  }
  if (!found.length || found.some(f => f.s === "negated")) return;
  const firm = found.find(f => f.s === "essential") ?? found.find(f => f.s === "preference");
  if (firm) patch.requirements.push({field: "min_seats", values: [String(firm.n)], priority: firm.s as Priority});
  else patch.clarify = {key: "seat_priority", n: found[0].n};
  patch.answered.push("space");
}

function money(raw: string, unit = ""): number | undefined {
  const digits = raw.replace(/[   .]/g, "").replace(",", ".");
  const n = Number(digits);
  if (!Number.isFinite(n) || n <= 0) return;
  const u = lower(unit);
  const value = /^(?:miljoner|miljon|milj|mkr)$/.test(u) ? n * 1_000_000 : /^(?:tusen|tkr|k|lakan)$/.test(u) ? n * 1000 : n;
  return Number.isSafeInteger(Math.round(value)) && value >= 10_000 && value <= 20_000_000 ? Math.round(value) : undefined;
}

function budget(text: string, asking: Ask | undefined, patch: Patch) {
  if (word("inget budgettak|ingen budget|ingen övre gräns|obegränsad budget|budget(?:en)? spelar ingen roll|inget tak").test(text)) {
    patch.unrestrictedBudget = true; patch.clear.push("max_price_sek"); patch.answered.push("budget"); return;
  }
  const pattern = /(?<![\p{L}\p{N}])(\d{1,3}(?:[   .]\d{3})+|\d+(?:,\d+)?)\s*(miljoner|miljon|milj|mkr|tusen|tkr|kr|kronor|sek|k|:-)?(?![\p{L}\p{N}])/giu;
  for (const m of text.matchAll(pattern)) {
    const unit = m[2] ?? "";
    const before = text.slice(0, m.index!).slice(-24);
    if (/(?:minst|över|från)\s*$/iu.test(before)) continue;
    // A unitless amount is a budget when the customer is answering the budget question or says so ("budget 200000").
    const contextual = !unit && !/(?<![\p{L}])(?:mil|km)(?![\p{L}])/iu.test(text)
      && (asking?.key === "budget" || /(?:budget(?:en)?|budgettak|max(?:imalt|pris)?|högst|upp till|pris(?:et)?|kosta)\s*(?:är|på|om|:)?\s*$/iu.test(before));
    if (!unit && !contextual) continue;
    if (/^(?:mil|km)$/iu.test(unit)) continue;
    const value = money(m[1], unit === "kr" || unit === "kronor" || unit === "sek" || unit === ":-" ? "" : unit);
    if (value) { patch.requirements.push({field: "max_price_sek", values: [String(value)], priority: "essential"}); patch.answered.push("budget"); return; }
  }
}

const DAILY = /om dagen|per dag|dagligen|\/dag|varje dag|tur och retur|t\/r|vardag|(?<![\p{L}])kör(?:er)?(?![\p{L}])|pendlar/iu;
const ODOMETER = /miltal|mätarställning|gått|(?:max|högst|under|mindre än|inte mer än|upp till)\s*$/iu;

function distances(text: string, asking: Ask | undefined, patch: Patch) {
  if (asking?.key === "driving_unit" && asking.n) {
    const unit = /^\s*(mil|km|kilometer)\b/iu.exec(text)?.[1];
    if (unit) { put(patch, "daily_distance_km", String(Math.round(asking.n * (lower(unit) === "mil" ? 10 : 1)))); patch.answered.push("driving"); return; }
  }
  if (asking?.key === "driving" && /^\s*(?:det )?varierar/iu.test(text)) { patch.answered.push("driving"); return; }
  if (asking?.key === "driving") {
    const bare = /^\s*(?:ca\.?|cirka|ungefär|runt)?\s*(\d+(?:[.,]\d+)?)\s*[.!]?\s*$/iu.exec(text);
    if (bare) { patch.clarify = {key: "driving_unit", n: Number(bare[1].replace(",", "."))}; return; }
  }
  const pattern = /(?<![\p{L}\p{N}])(\d{1,3}(?:[   ]\d{3})+|\d+(?:[.,]\d+)?)\s*(mil|km|kilometer)(?![\p{L}])/giu;
  for (const m of text.matchAll(pattern)) {
    const n = Number(m[1].replace(/[   ]/g, "").replace(",", "."));
    const km = Math.round(n * (lower(m[2]) === "mil" ? 10 : 1));
    const s = scope(text, m.index!, m.index! + m[0].length);
    const before = text.slice(0, m.index!);
    if (ODOMETER.test(before.slice(-30)) || /miltal|mätarställning|gått/iu.test(s.clause)) {
      patch.requirements.push({field: "max_mileage_km", values: [String(km)], priority: "essential"});
    } else if (DAILY.test(s.clause) || asking?.key === "driving") {
      put(patch, "daily_distance_km", String(km)); patch.answered.push("driving");
    }
  }
}

function put(patch: Patch, field: Fact["field"], value: string) {
  patch.facts = [...patch.facts.filter(f => f.field !== field), {field, value}];
}

function charging(text: string, asking: Ask | undefined, patch: Patch) {
  if (asking?.key !== "charging" && !/ladd(?:a|ning|box|möjlighet)/iu.test(text)) return;
  if (/laddhybrid|elbil/iu.test(text) && !/kan (?:inte )?ladda|ladda (?:hemma|på)|laddmöjlighet|laddbox|laddning/iu.test(text)) return;
  const home = /hemma|hemmet|egen laddbox|laddbox hemma|villa/iu.test(text), work = /jobbet|arbetet|på jobb|jobb/iu.test(text);
  const none = /ingen laddmöjlighet|kan inte ladda|inte ladda|ingen laddning|saknar laddning|inte hemma eller/iu.test(text) || asking?.key === "charging" && /^\s*nej\b/iu.test(text);
  const value = none ? "unavailable" : home && work || /både|båda/iu.test(text) ? "both" : home ? "home" : work ? "work" : undefined;
  if (value) { put(patch, "home_charging", value); patch.answered.push("charging"); }
}

/** Answers to the use question; outside it, only phrasings that unambiguously describe use. */
const USE_ANSWER: [RegExp, string][] = [[/pendl/iu, "commute"], [/familj/iu, "family"], [/korta (?:turer|resor)|ärenden/iu, "short"], [/blandad/iu, "mixed"]];
const USE_ANYWHERE: [RegExp, string][] = [[/(?<![\p{L}])(?:pendla|pendlar|pendling)(?![\p{L}])/iu, "commute"], [/mest korta (?:turer|resor)/iu, "short"], [/familjens vardag/iu, "family"]];
function use(text: string, asking: Ask | undefined, patch: Patch) {
  const found = (asking?.key === "use" ? USE_ANSWER : USE_ANYWHERE).find(([pattern]) => pattern.test(text));
  if (found) { put(patch, "driving_pattern", found[1]); patch.answered.push("use"); }
}

const ZERO = "inga|ingen|inget|noll|inte några|inte någon|inte nåt|inte något";
const CHILD = "barn|barnen|ungar|unge|ungen|kids";

/** Number of children only: never total occupants and never a seat requirement. Explicit zero is "0". */
function children(text: string, patch: Patch) {
  const pattern = new RegExp(`(?<![${L}])(${ZERO}|${COUNT})\\s+(?:små\\s+|egna\\s+)?(?:${CHILD})(?![${L}])`, "giu");
  let value: string | undefined;
  for (const m of text.matchAll(pattern)) {
    const token = lower(m[1]);
    const zero = new RegExp(`^(?:${ZERO})$`, "iu").test(token);
    // "inte 2 barn" denies a count; it never asserts one.
    if (!zero && /(?:inte|ej|icke)\s+(?:\p{L}+\s+)?$/iu.test(text.slice(0, m.index).slice(-16))) continue;
    const n = zero ? 0 : count(token);
    if (n !== undefined && n >= 0 && n <= 20) value = String(n);
  }
  if (value === undefined && word("barnlösa|barnfria|utan barn").test(text)) value = "0";
  if (value !== undefined) put(patch, "children", value);
}

function people(text: string, asking: Ask | undefined, patch: Patch) {
  children(text, patch);
  const persons = new RegExp(`(?:vi är|vi blir|plats för)\\s+(${COUNT})(?:\\s+(?:personer|pers|st))?(?![${L}])|(?<![${L}])(${COUNT})\\s+(?:personer|pers)(?![${L}])`, "iu").exec(text);
  const bare = asking?.key === "space" ? new RegExp(`^\\s*(?:vi är\\s+)?(${COUNT})\\s*(?:personer|pers|st)?(?:\\s+inklusive föraren)?\\s*[.!]?\\s*$`, "iu").exec(text) : null;
  // "plats för två barn" counts children, not everyone travelling.
  const childrenFollow = !!persons && /^\s*(?:små\s+)?barn/iu.test(text.slice(persons.index + persons[0].length));
  const n = persons && !childrenFollow ? count(persons[1] ?? persons[2]) : bare ? count(bare[1]) : undefined;
  if (n && n >= 1 && n <= 30) { put(patch, "passengers", String(n)); patch.answered.push("space"); }
}

function equipment(text: string, patch: Patch) {
  const tow = /dragkrok/iu.exec(text);
  if (tow) {
    const s = scope(text, tow.index, tow.index + tow[0].length);
    if (/behöver inte|inget krav|spelar ingen roll|inte nödvändig/iu.test(s.clause)) patch.clear.push("towbar_fitted");
    else if (/(?:utan|ingen)\s+(?:\p{L}+\s+)?$/iu.test(s.localBefore)) patch.requirements.push({field: "towbar_fitted", values: ["false"], priority: "preference"});
    else {
      const st = strength(text, tow.index, tow.index + tow[0].length);
      // Accepting a retrofit means a fitted towbar is welcome, not required.
      const retrofit = /eftermont|kan monteras|montera/iu.test(s.clause);
      if (st !== "negated") patch.requirements.push({field: "towbar_fitted", values: ["true"], priority: st === "essential" && !retrofit ? "essential" : "preference"});
    }
  }
  const awd = /(?<![\p{L}\p{N}])(?:4\s*wheel\s*drive|four[ -]wheel[ -]drive|fyrhjulsdrift|fyrhjulsdriven|fyrhjulsdrivet|4wd|awd|4x4)(?![\p{L}\p{N}])/iu.exec(text);
  if (awd) {
    const st = strength(text, awd.index, awd.index + awd[0].length);
    if (st !== "negated") patch.requirements.push({field: "drivetrain", values: ["four_wheel_drive"], priority: st === "preference" || st === "ambiguous" ? "preference" : "essential"});
  }
}

const FUELS: [RegExp, string][] = [
  [/(?<![\p{L}])(?:laddhybrid\p{L}*|plug-?in(?:hybrid)?|phev)(?![\p{L}])/giu, "plug_in_hybrid"],
  [/(?<![\p{L}])(?:elbil\p{L}*|helel|el)(?![\p{L}])/giu, "electric"],
  [/(?<![\p{L}])(?:hybrid\p{L}*|elhybrid|mildhybrid)(?![\p{L}])/giu, "hybrid"],
  [/(?<![\p{L}])bensin\p{L}*(?![\p{L}])/giu, "petrol"],
  [/(?<![\p{L}])diesel\p{L}*(?![\p{L}])/giu, "diesel"],
];
const ALL_FUELS = ["petrol", "diesel", "hybrid", "plug_in_hybrid", "electric"];
function fuels(text: string, asking: Ask | undefined, patch: Patch) {
  if (asking?.key === "charging") return;
  const wanted: Record<Priority, string[]> = {essential: [], preference: []};
  const excluded: string[] = [];
  for (const [pattern, value] of FUELS) {
    for (const m of text.matchAll(pattern)) {
      if (value === "electric" && /^el$/iu.test(m[0]) && !/(?:vill ha|helst|gärna|bara|en|ska vara|måste vara|eller)\s*$/iu.test(text.slice(0, m.index).slice(-14)) && !/^\s*(?:eller|bil)/iu.test(text.slice(m.index! + 2))) continue;
      const st = strength(text, m.index!, m.index! + m[0].length);
      if (st === "negated" && /(?:inte|ingen|utan)\s*$/iu.test(text.slice(0, m.index).slice(-8))) excluded.push(value);
      else if (st === "essential") wanted.essential.push(value);
      else if (st !== "negated") wanted.preference.push(value);
    }
  }
  if (excluded.length && !wanted.essential.length) patch.requirements.push({field: "fuel_type", values: ALL_FUELS.filter(f => !excluded.includes(f)), priority: "essential"});
  else if (wanted.essential.length) patch.requirements.push({field: "fuel_type", values: [...new Set(wanted.essential)], priority: "essential"});
  if (wanted.preference.length) patch.requirements.push({field: "fuel_type", values: [...new Set(wanted.preference)], priority: "preference"});
}

function gearbox(text: string, asking: Ask | undefined, patch: Patch) {
  const m = /(?<![\p{L}])(automat\p{L}*|automatisk\p{L}*|manuell\p{L}*|växla själv)(?![\p{L}])/iu.exec(text);
  if (!m) return;
  let value = /^auto/iu.test(m[1]) ? "automatic" : "manual";
  const st = strength(text, m.index, m.index + m[0].length);
  if (st === "negated") { if (/(?:inte|ingen)\s*$/iu.test(text.slice(0, m.index).slice(-8))) value = value === "automatic" ? "manual" : "automatic"; else return; }
  patch.requirements.push({field: "transmission", values: [value], priority: asking?.key === "gearbox" || st === "essential" || st === "negated" ? "essential" : "preference"});
}

const BODIES: [RegExp, string][] = [[/halvkombi/iu, "hatchback"], [/(?<!halv)kombi/iu, "estate"], [/(?<![\p{L}])suv(?![\p{L}])/iu, "suv"], [/sedan/iu, "sedan"],
  [/minibuss|familjebuss|(?<![\p{L}])mpv(?![\p{L}])/iu, "mpv"], [/skåpbil|transportbil/iu, "van"], [/pickup/iu, "pickup"], [/cabriolet|(?<![\p{L}])cab(?![\p{L}])/iu, "convertible"], [/coupé|coupe/iu, "coupe"]];
function body(text: string, patch: Patch) {
  const values: string[] = [];
  let priority: Priority = "preference";
  for (const [pattern, value] of BODIES) {
    const m = pattern.exec(text);
    if (!m) continue;
    const st = strength(text, m.index, m.index + m[0].length);
    if (st === "negated") continue;
    values.push(value);
    if (st === "essential" && /måste|bara|endast|krav/iu.test(scope(text, m.index, m.index + m[0].length).local)) priority = "essential";
  }
  if (values.length) patch.requirements.push({field: "body_type", values: [...new Set(values)], priority});
}

function year(text: string, asking: Ask | undefined, patch: Patch) {
  const m = /(?:(från|tidigast|nyare än|minst|efter|inte äldre än)\s*(?:årsmodell\s*)?|årsmodell\s*)((?:19|20)\d{2})(?!\d)/iu.exec(text)
    ?? (asking?.key === "min_year" ? /(?<!\d)((?:19|20)\d{2})(?!\d)/u.exec(text) : null);
  if (!m) return;
  const raw = Number(m[2] ?? m[1]);
  const y = /nyare än|efter/iu.test(m[1] ?? "") ? raw + 1 : raw;
  patch.requirements.push({field: "min_year", values: [String(y)], priority: "essential"});
}

function seatPriority(text: string, asking: Ask | undefined, patch: Patch) {
  if (asking?.key !== "seat_priority" || !asking.n) return;
  const choice = /^\s*(?:ett\s+)?(krav|önskemål)\b|^\s*(måste|helst)\b/iu.exec(text);
  if (!choice) return;
  const essential = /krav|måste/iu.test(choice[0]);
  patch.requirements.push({field: "min_seats", values: [String(asking.n)], priority: essential ? "essential" : "preference"});
  patch.answered.push("space");
}

/**
 * Offline fallback only. Live, DeepSeek classifies every free-text turn this layer does not fully
 * understand. Here a few unambiguous shapes are recognised by structure; anything else stays
 * unclassified and gets a neutral reply, so no intent is ever invented.
 */
export function conversationalAct(message: string): Act | undefined {
  const t = lower(direct(message)).replace(/\s+/g, " ").trim();
  if (word("varför").test(t) && /föreslog|föreslår|förslag|valde|visade|visar|rekommender|(?:den|denna|de) (?:här )?bil/iu.test(t)) return "explain";
  if (word("bilval|vem är du|vad är du|vad (?:kan|gör) (?:du|ni)|hur fungerar (?:det här|det|du|tjänsten)|är du en (?:robot|ai|bot|människa)").test(t)) return "about_bilval";
  if (/^(?:hej|hejsan|hallå|tjena|tjenare|tja|god (?:morgon|dag|middag|kväll)|hello|hi)(?:[\s,!.]+(?:där|igen|bilval))?[\s!.]*$/iu.test(t)) return "greeting";
  if (/(?:fungerar|funkar) inte|blev fel|du (?:förstår|lyssnar) inte|jag (?:sa|skrev) ju|samma fråga|irriter|frustrer/iu.test(t)) return "frustration";
}

/**
 * The only replies that approve a summary: complete phrases, compared whole after normalization
 * (case, surrounding whitespace and trailing punctuation). Anything more or different — "ja men nej",
 * "ja idiot", "ja, ändra budgeten först", a longer message that starts with yes — is not an approval,
 * whatever the model makes of it and whether or not the model is available.
 */
const APPROVALS = new Set(["ja", "japp", "jo", "absolut", "visst", "gärna", "okej", "ok", "kör", "kör på", "precis", "stämmer", "det stämmer",
  "låter bra", "ja tack", "ja gärna", "ja absolut", "ja visst", "ja kör", "ja det stämmer", "ja det låter bra", "ja stämmer", "ja precis",
  "visa förslag", "ja visa förslag", "ja visa förslagen", "ja tack visa förslag", "ja ta fram förslag", "ta fram förslag"]);
export const normalizeReply = (message: string) => lower(message).replace(/[.,!:;…]+/gu, " ").replace(/\s+/g, " ").trim();
export const isApproval = (message: string) => APPROVALS.has(normalizeReply(message));

const FEEDBACK: [RegExp, string][] = [[/för dyr/iu, "price"], [/växellåd/iu, "gearbox"], [/för gaml|miltal|för hög mil/iu, "age"], [/storlek|för små|för liten|för stor|plats/iu, "size"], [/något annat|annat/iu, "other"]];

export function understand(message: string, asking?: Ask): {patch: Patch; intent: Intent; understood: boolean} {
  const text = direct(message).replace(/\s+/g, " ").trim();
  const patch = emptyPatch();
  const t = lower(text);
  const intent: Intent = {
    restart: /^(?:börja om|ny sökning|starta om)\b/iu.test(t),
    approve: asking?.key === "approval" && direct(message).trim() === message.trim() && isApproval(message),
    showNow: /visa (?:förslag|bilar|alternativ|resultat)|inga fler frågor|hoppa över frågorna|vill se (?:bilar|förslag|alternativ)/iu.test(t) && !/visa (?:andra|fler|nya)/iu.test(t) && !/inte visa|visa inte/iu.test(t),
    more: /visa (?:andra|fler|nya) (?:alternativ|bilar|förslag)|(?:fler|andra) förslag|något annat alternativ/iu.test(t),
    dissatisfied: /gillar inte|passar inte|inte (?:rätt|bra|intressant)|fel bil|nej tack|inget för mig|känns fel|inte vad jag/iu.test(t),
    change: /(?<![\p{L}])ändra(?![\p{L}])/iu.test(t) && !/(?:inte|ej|aldrig) ändra/iu.test(t),
    help: /hjälp mig välja|vad rekommenderar|vad tycker du/iu.test(t),
    declined: /^(?:vet inte|ingen aning|spelar ingen roll|osäker|hoppa över|vill inte svara|inget särskilt|nej,? inte direkt)\b/iu.test(t),
    rejectPositions: [...t.matchAll(/(?:inte|ej)\s+(?:den|bil|alternativ|nummer|nr\.?)\s*(?:nummer\s*|nr\.?\s*)?(\d)(?!\d)|ta bort\s+(?:den|bil|alternativ|nummer|nr\.?)?\s*(\d)(?!\d)/giu)].map(m => Number(m[1] ?? m[2])),
    rejectMakes: [...t.matchAll(/(?:inte|ingen|ta bort)\s+(?:någon\s+)?(opel|volvo|volkswagen|vw|toyota|kia|hyundai|ford|bmw|audi|mercedes|skoda|renault|peugeot|citroën|citroen|nissan|mazda|tesla|seat|cupra|polestar|mg|byd|dacia|fiat|suzuki|subaru|mitsubishi|lexus)(?![\p{L}])/giu)].map(m => m[1]),
  };
  if (asking?.key === "feedback") intent.feedback = FEEDBACK.find(([p]) => p.test(t))?.[1];
  if (asking?.key === "feedback_text" && !intent.restart) intent.feedback = "text";
  seatPriority(text, asking, patch);
  if (!patch.requirements.length) seats(text, patch);
  people(text, asking, patch);
  use(text, asking, patch);
  distances(text, asking, patch);
  charging(text, asking, patch);
  budget(text, asking, patch);
  equipment(text, patch);
  fuels(text, asking, patch);
  gearbox(text, asking, patch);
  body(text, patch);
  year(text, asking, patch);
  if (intent.declined && asking && ["use", "space", "driving", "charging", "budget"].includes(asking.key)) {
    patch.answered.push(asking.key === "driving_unit" ? "driving" : asking.key as Topic);
  }
  patch.answered = [...new Set(patch.answered)];
  const anyIntent = intent.restart || intent.approve || intent.showNow || intent.more || intent.dissatisfied || intent.change || intent.help || intent.declined
    || intent.rejectPositions.length > 0 || intent.rejectMakes.length > 0 || !!intent.feedback;
  return {patch, intent, understood: !patchIsEmpty(patch) || anyIntent};
}
