import type { Car, EvidenceStatus, Field, Profile, Requirement } from "./types";

export const DISPLAY_LIMIT = 5;

/** What a fixed-price car costs the buyer: the price plus any mandatory buyer fee. Null when the
 * price is not a fixed price with a known VAT treatment, so it is never compared with a budget. */
export function budgetPrice(car: Car): number | null {
  return car.price_sek === null || car.price_type !== "fixed" ? null : car.price_sek + (car.buyer_fee_sek ?? 0);
}

/** The amount lists are sorted by: the amount the card shows prominently (the total when a fee is known). */
export const displayPrice = (car: Car): number => budgetPrice(car) ?? car.price_sek ?? Infinity;

/** Requirements count every person including the driver. The source may not state its convention. */
export function seatStatus(car: Car, minimum: number): EvidenceStatus {
  if (car.seats_count === null) return "unknown";
  if (car.seats_count_basis === "total_seating_positions" || car.seats_include_driver === true) return car.seats_count >= minimum ? "satisfied" : "contradicted";
  if (car.seats_include_driver === false) return car.seats_count + 1 >= minimum ? "satisfied" : "contradicted";
  // Unstated convention: the count is either the total or excludes the driver.
  if (car.seats_count >= minimum) return "satisfied";
  return car.seats_count + 1 < minimum ? "contradicted" : "unknown";
}

export function status(car: Car, r: Requirement): EvidenceStatus {
  const v = r.values;
  switch (r.field) {
    case "min_seats": return seatStatus(car, Number(v[0]));
    case "max_price_sek": { const price = budgetPrice(car); return price === null ? "unknown" : price <= Number(v[0]) ? "satisfied" : "contradicted"; }
    // Retrofit availability is a separate fact and never satisfies an installed towbar.
    case "towbar_fitted": return car.towbar_fitted === null ? "unknown" : String(car.towbar_fitted) === v[0] ? "satisfied" : "contradicted";
    case "max_mileage_km": return car.mileage_km === null ? "unknown" : car.mileage_km <= Number(v[0]) ? "satisfied" : "contradicted";
    case "min_year": return car.year === null ? "unknown" : car.year >= Number(v[0]) ? "satisfied" : "contradicted";
    default: {
      const value = car[r.field];
      return value === null ? "unknown" : v.includes(value) ? "satisfied" : "contradicted";
    }
  }
}

/** Situation facts become requirements only where they are unambiguous: a passenger count needs that many seats. */
export function matchingRequirements(profile: Profile): Requirement[] {
  const passengers = profile.facts.find(f => f.field === "passengers");
  const derived: Requirement[] = passengers && !profile.requirements.some(r => r.field === "min_seats" && r.priority === "essential" && Number(r.values[0]) >= Number(passengers.value))
    ? [{field: "min_seats", values: [passengers.value], priority: "essential"}] : [];
  return [...profile.requirements, ...derived];
}

/** Space for children, child seats and luggage is never established by a seat count or a model name. */
export function unverifiableNeeds(profile: Profile): string[] {
  const children = Number(profile.facts.find(f => f.field === "children")?.value ?? 0);
  if (children > 0) return ["Utrymmesbehov ej verifierade: barnstolarnas passform och bagageutrymmet framgår inte av annonsen."];
  // Family use without children (or with an explicit zero) still needs luggage space, never child seats.
  return profile.facts.some(f => f.field === "driving_pattern" && f.value === "family") ? ["Utrymmesbehov ej verifierade: bagageutrymmet framgår inte av annonsen."] : [];
}

export interface Evaluated { car: Car; unknown: Requirement[]; satisfied: Requirement[]; preferenceScore: number }
export interface Excluded { car: Car; reasons: (Field | "rejected")[] }

/** Filtering, ranking and the display limit are separate steps. */
export function evaluate(profile: Profile, inventory: Car[], rejectedIds: string[] = []) {
  const requirements = matchingRequirements(profile);
  const essential = requirements.filter(r => r.priority === "essential");
  const preferred = requirements.filter(r => r.priority === "preference");
  const eligible: Evaluated[] = [];
  const excluded: Excluded[] = [];
  for (const car of inventory) {
    if (rejectedIds.includes(car.id)) { excluded.push({car, reasons: ["rejected"]}); continue; }
    const contradicted = essential.filter(r => status(car, r) === "contradicted");
    if (contradicted.length) { excluded.push({car, reasons: [...new Set(contradicted.map(r => r.field))]}); continue; }
    eligible.push({car, unknown: essential.filter(r => status(car, r) === "unknown"),
      satisfied: requirements.filter(r => status(car, r) === "satisfied"),
      preferenceScore: preferred.filter(r => status(car, r) === "satisfied").length});
  }
  const ranked = [...eligible].sort((a, b) => b.preferenceScore - a.preferenceScore
    || displayPrice(a.car) - displayPrice(b.car) || a.car.id.localeCompare(b.car.id));
  return {ranked, excluded, shown: ranked.slice(0, DISPLAY_LIMIT), sortedBy: preferred.length ? "preferences_then_price" as const : "price_ascending" as const};
}
