import type { AiFact, AiMatch, AiRequirement } from "./ai-search";
import {
  bodyLabel,
  drivetrainLabel,
  formatMileageMil,
  formatPriceSek,
  fuelLabel,
  transmissionLabel,
} from "./listings";

/** Display one requirement value in Swedish (prices in kr, odometer km → mil). */
export function formatRequirementValue(field: string, value: string): string {
  const n = Number(value);
  if (field === "max_price_sek" && value.trim() && Number.isFinite(n)) return formatPriceSek(n);
  if (field === "max_mileage_km" && value.trim() && Number.isFinite(n)) return formatMileageMil(n);
  if (field === "fuel_type") return fuelLabel(value);
  if (field === "transmission") return transmissionLabel(value);
  if (field === "drivetrain") return drivetrainLabel(value);
  if (field === "body_type") return bodyLabel(value) ?? value;
  if (field === "min_seats" && /^\d+$/.test(value)) return `${value} sittplatser`;
  if (field === "towbar_fitted") return value === "true" ? "Monterad dragkrok" : value === "false" ? "Utan dragkrok" : value;
  return value;
}

/** Short chip text for a requirement, e.g. "Max 250 000 kr", "Automat", "El / Hybrid". */
export function requirementChip(req: AiRequirement): string {
  const values = req.values.map((v) => formatRequirementValue(req.field, v)).filter(Boolean);
  const joined = values.join(" / ");
  if (!joined) return "";
  if (req.field === "min_seats") return `Minst ${joined}`;
  if (req.field.startsWith("max_")) return `Max ${joined}`;
  if (req.field.startsWith("min_")) return `Från ${joined}`;
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

/** Full sentence form for the expandable profile section. */
export function requirementDetail(req: AiRequirement): string {
  const joined = req.values.map((v) => formatRequirementValue(req.field, v)).join(" eller ");
  if (req.field === "min_seats") return `Minst ${joined} inklusive föraren`;
  if (req.field.startsWith("max_")) return `Högst ${joined}`;
  if (req.field.startsWith("min_")) return `Från ${joined}`;
  return joined || "—";
}

/* ---------- Situation facts (profile.facts) ---------- */

/** Swedish text for each documented home_charging value. Not a boolean. */
const CHARGING_LABELS: Record<string, string> = {
  home: "Kan ladda hemma",
  work: "Kan ladda på jobbet",
  both: "Kan ladda hemma och på jobbet",
  // "inte … eller …" = neither location is available (confirmed backend wording).
  unavailable: "Kan inte ladda hemma eller på jobbet",
  no_home: "Kan inte ladda hemma",
  no_work: "Kan inte ladda på jobbet",
};

/** Swedish text for each documented long_journeys value. */
const JOURNEY_LABELS: Record<string, string> = {
  rarely: "Sällan långresor",
  monthly: "Långresor varje månad",
  weekly: "Långresor varje vecka",
};

/**
 * Chip text for one fact, or "" when the value isn't one we can show
 * truthfully. daily_distance_km is kilometres per day → mil per day (÷ 10).
 * passengers is an integer string "1"–"30" that includes the driver.
 */
export function factChip(fact: AiFact): string {
  if (fact.field === "daily_distance_km") {
    const km = Number(fact.value);
    if (!fact.value.trim() || !Number.isFinite(km) || km < 0) return "";
    const mil = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 1 }).format(km / 10);
    return `${mil} mil/dag`;
  }
  if (fact.field === "passengers") {
    if (!/^\d+$/.test(fact.value)) return "";
    const n = Number(fact.value);
    if (n < 1 || n > 30) return "";
    return n === 1 ? "1 person inkl. förare" : `${n} personer inkl. förare`;
  }
  if (fact.field === "child_seats") {
    // Same wording as the backend's own "2 barnstolar".
    if (!/^\d+$/.test(fact.value)) return "";
    const n = Number(fact.value);
    if (n < 1 || n > 10) return "";
    return n === 1 ? "1 barnstol" : `${n} barnstolar`;
  }
  if (fact.field === "luggage") {
    // Already Swedish text from the backend, e.g. "Mycket bagage".
    const t = fact.value.trim();
    return t.length > 0 && t.length <= 60 ? t : "";
  }
  if (fact.field === "long_journeys") return JOURNEY_LABELS[fact.value] ?? "";
  if (fact.field === "home_charging") return CHARGING_LABELS[fact.value] ?? "";
  return "";
}

/** Label for the fact's row in "Det här har jag förstått". */
export function factLabel(field: string): string {
  if (field === "daily_distance_km") return "Daglig körsträcka";
  if (field === "long_journeys") return "Längre resor";
  if (field === "passengers") return "Antal personer";
  if (field === "child_seats") return "Barnstolar";
  if (field === "luggage") return "Bagage";
  if (field === "home_charging") return "Laddning";
  return field.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Facts in a fixed order, looked up by field — never by position. Unknown or missing facts are hidden. */
export function visibleFacts(facts: AiFact[] | undefined): AiFact[] {
  const order = [
    "daily_distance_km",
    "long_journeys",
    "passengers",
    "child_seats",
    "luggage",
    "home_charging",
  ];
  return order
    .map((field) => (facts ?? []).find((f) => f.field === field))
    .filter((f): f is AiFact => !!f && factChip(f) !== "");
}

/**
 * Fields whose values are alternatives ("El eller Hybrid", "Stockholm eller
 * Göteborg"). Every other field — e.g. driving_habits — holds separate facts
 * that are all true at once, so they must never be joined with "eller".
 */
const ALTERNATIVE_FIELDS = new Set(["fuel_type", "transmission", "body_type", "location"]);

/**
 * Split fact-type requirements into one entry per value, so "Pendlar 5 mil om
 * dagen" and "Kan ladda hemma" show as two separate confirmed facts.
 */
export function separateFacts(reqs: AiRequirement[]): AiRequirement[] {
  return reqs.flatMap((r) => {
    const alternatives =
      ALTERNATIVE_FIELDS.has(r.field) || r.field.startsWith("max_") || r.field.startsWith("min_");
    if (alternatives || r.values.length < 2) return [r];
    return r.values.map((v) => ({ ...r, values: [v] }));
  });
}

/* ---------- Match classification ---------- */

/** Profile requirement fields that describe space / family needs. */
const SPACE_FIELDS = new Set(["space_requirements"]);

/** The backend's own label for unverified space needs, e.g. "Utrymmesbehov ej verifierade: 4 personer …". */
const SPACE_LABEL = /^utrymmesbehov ej verifierade\b/i;

/**
 * The match's unverifiedRequirements entries that refer to the visitor's
 * space/family need: entries the backend labels "Utrymmesbehov ej
 * verifierade…", or that contain one of the space requirement's values
 * (e.g. "familj med två barn"). Empty when the backend didn't flag any.
 */
export function unverifiedSpaceItems(match: AiMatch, requirements: AiRequirement[]): string[] {
  const values = requirements
    .filter((r) => SPACE_FIELDS.has(r.field))
    .flatMap((r) => r.values)
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  return match.unverifiedRequirements.filter((u) => {
    if (SPACE_LABEL.test(u.trim())) return true;
    const text = u.toLowerCase();
    return values.some((v) => text.includes(v));
  });
}

/**
 * The single status badge on a recommendation card, derived only from the
 * backend's classification (match vs. candidate) and its unverified entries —
 * never a frontend suitability claim. When space needs are unverified, that is
 * the one visible badge; a candidate's "Preliminärt alternativ" status then
 * moves to `hidden` (screen-reader text and the card's details).
 */
export function cardBadge(
  match: AiMatch,
  candidate: boolean,
  spaceItems: string[],
): { label: string; tone: "warning" | "primary" | "neutral"; hidden: string | null } {
  if (spaceItems.length)
    return {
      label: "Utrymmesbehov ej verifierade",
      tone: "warning",
      hidden: candidate ? "Preliminärt alternativ" : null,
    };
  if (candidate) return { label: "Preliminärt alternativ", tone: "warning", hidden: null };
  return match.unverifiedRequirements.length
    ? { label: "Delvis verifierad", tone: "neutral", hidden: null }
    : { label: "Verifierad matchning", tone: "primary", hidden: null };
}

/**
 * Split a match's compromises and unverified requirements into the ones worth
 * showing up front and the supporting details. Nothing is dropped, and an entry
 * the backend sends in both lists appears once. The fictional-car note and any
 * unverified requirement already summarised by a card label (`covered`) move
 * behind "Visa detaljer"; other unverified requirements stay visible.
 */
export function splitCompromises(
  match: AiMatch,
  covered: string[] = match.unverifiedRequirements,
): { important: string[]; supporting: string[] } {
  const hidden = new Set(covered);
  const important: string[] = [];
  const supporting: string[] = [];
  const all = [...new Set([...match.compromises, ...match.unverifiedRequirements])];
  for (const c of all) {
    if (hidden.has(c) || /^fiktiv demobil/i.test(c.trim())) supporting.push(c);
    else important.push(c);
  }
  return { important, supporting };
}

/**
 * Factual line above the shortlist: the number of cards actually rendered
 * (never a maximum from the reply text). No claims about fit.
 */
export function shortlistCount(shown: number, candidates: boolean): string {
  if (candidates) return shown === 1 ? "1 preliminärt alternativ" : `${shown} preliminära alternativ`;
  return shown === 1 ? "1 bil" : `${shown} bilar`;
}

/** Count line for a mixed reply, from the cards rendered in each group. */
export function mixedCount(matches: number, candidates: number): string {
  const m = matches === 1 ? "1 verifierad matchning" : `${matches} verifierade matchningar`;
  return `${m} och ${candidatesHeading(candidates)}`;
}

/** Heading of the verified group in a mixed reply, with its rendered count. */
export function matchesHeading(n: number): string {
  return n === 1 ? "1 verifierad matchning" : `${n} verifierade matchningar`;
}

/** Heading of the unchecked group in a mixed reply, with its rendered count. */
export function candidatesHeading(n: number): string {
  return n === 1 ? "1 okontrollerat alternativ" : `${n} okontrollerade alternativ`;
}

/** Note for cars left out because their listing data contradicts an essential requirement. */
export function withheldNote(n: number): string {
  if (n <= 0) return "";
  return n === 1
    ? "1 bil i svaret visas inte, eftersom uppgifterna i annonsen strider mot ett av dina krav."
    : `${n} bilar i svaret visas inte, eftersom uppgifterna i annonserna strider mot dina krav.`;
}
