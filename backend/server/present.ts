import type { Car, Profile, Requirement } from "./types";
import { budgetPrice, evaluate, matchingRequirements, status, unverifiableNeeds, type Evaluated, type Excluded } from "./match";
import { distanceText, fact, FUEL, kr } from "./profile";
import type { PublicCar } from "./inventory";
import { insights, type Insights } from "./insights";

/** Card texts are built only from snapshot fields; nothing is inferred from names or photos. */

const mil = (km: number) => `${new Intl.NumberFormat("sv-SE").format(Math.round(km / 10)).replace(/[  ]/g, " ")} mil`;
const GEAR: Record<string, string> = {automatic: "automat", manual: "manuell växellåda"};
const LABEL: Record<string, string> = {
  max_price_sek: "budget", min_seats: "antal sittplatser", towbar_fitted: "monterad dragkrok", drivetrain: "fyrhjulsdrift",
  fuel_type: "drivmedel", transmission: "växellåda", body_type: "kaross", max_mileage_km: "mätarställning", min_year: "årsmodell", rejected: "bortvald",
};

export function seatFact(car: Car): string {
  if (car.seats_count === null) return "Antal sittplatser framgår inte av annonsen.";
  const basis = car.seats_count_basis === "total_seating_positions" || car.seats_include_driver === true ? " totalt, inklusive föraren"
    : car.seats_include_driver === false ? " utöver föraren" : "; det framgår inte om föraren räknas in";
  return `Annonsen anger ${car.seats_count} sittplatser${basis}.`;
}

function requirementFact(car: Car, r: Requirement, profile: Profile): string | undefined {
  switch (r.field) {
    case "min_seats": return seatFact(car);
    case "towbar_fitted":
      if (car.towbar_fitted === true) return "Monterad dragkrok enligt annonsen.";
      if (car.towbar_fitted === false) return car.towbar_retrofit_available ? "Ingen monterad dragkrok, men annonsen anger att en kan eftermonteras." : "Annonsen anger att dragkrok saknas.";
      return "Om bilen har monterad dragkrok framgår inte av annonsen.";
    case "drivetrain": return car.drivetrain === "four_wheel_drive" ? "Fyrhjulsdrift enligt annonsen." : car.drivetrain ? "Tvåhjulsdrift enligt annonsen." : "Drivningen framgår inte av annonsen.";
    case "max_price_sek": {
      const budget = Number(r.values[0]), total = budgetPrice(car);
      if (car.price_sek === null) return "Priset framgår inte av annonsen.";
      if (car.price_type === "fixed_vat_unclear") return `Annonsen anger ${kr(car.price_sek)} men inte om priset är inklusive moms.`;
      if (total !== null && car.buyer_fee_sek) return `${kr(car.price_sek)} plus förmedlingsavgift ${kr(car.buyer_fee_sek)}, totalt ${kr(total)} – ${total <= budget ? "inom" : "över"} din budget på ${kr(budget)}.`;
      return `${kr(car.price_sek)} – ${car.price_sek <= budget ? "inom" : "över"} din budget på ${kr(budget)}.`;
    }
    case "max_mileage_km": return car.mileage_km === null ? "Mätarställningen framgår inte." : `Har gått ${mil(car.mileage_km)}.`;
    case "min_year": return car.year === null ? "Årsmodellen framgår inte." : `Årsmodell ${car.year}.`;
    default: return undefined;
  }
}

function explanation(e: Evaluated, profile: Profile): string {
  const car = e.car, parts: string[] = [];
  const reqs = matchingRequirements(profile);
  for (const field of ["min_seats", "towbar_fitted", "drivetrain"] as const) {
    const r = reqs.find(x => x.field === field);
    if (r) parts.push(requirementFact(car, r, profile)!);
  }
  const gear = car.transmission ? GEAR[car.transmission] : null, fuel = car.fuel_type ? FUEL[car.fuel_type] : null;
  if (gear || fuel) parts.push(`${[gear, fuel].filter(Boolean).join(" och ").replace(/^./, c => c.toUpperCase())}.`);
  if (car.year !== null || car.mileage_km !== null) parts.push([car.year !== null ? `Årsmodell ${car.year}` : "", car.mileage_km !== null ? `${mil(car.mileage_km)}` : ""].filter(Boolean).join(", ") + ".");
  const budget = reqs.find(r => r.field === "max_price_sek");
  if (budget) parts.push(requirementFact(car, budget, profile)!);
  // Without a budget the price facts are still stated: a buyer fee and its total, or unclear VAT.
  else if (car.price_sek !== null && car.buyer_fee_sek && budgetPrice(car) !== null)
    parts.push(`${car.dealer_name ?? "Handlaren"} tar ut en förmedlingsavgift på ${kr(car.buyer_fee_sek)} utöver priset ${kr(car.price_sek)}, totalt ${kr(budgetPrice(car)!)}.`);
  else if (car.price_sek !== null && car.price_type === "fixed_vat_unclear") parts.push(`Annonsen anger ${kr(car.price_sek)} men inte om priset är inklusive moms.`);
  const charging = fact(profile, "home_charging");
  if ((car.fuel_type === "electric" || car.fuel_type === "plug_in_hybrid") && charging && charging !== "unavailable")
    parts.push("Med din laddmöjlighet kan den laddas i vardagen; räckvidden står dock inte i annonsen.");
  return parts.join(" ");
}

function compromises(e: Evaluated, profile: Profile): string[] {
  const out: string[] = [];
  for (const r of matchingRequirements(profile).filter(x => x.priority === "preference")) {
    const s = status(e.car, r);
    if (s === "satisfied") continue;
    const detail = requirementFact(e.car, r, profile) ?? (r.field === "transmission" ? (e.car.transmission ? `Annonsen anger ${GEAR[e.car.transmission]}.` : "Växellådan framgår inte.")
      : r.field === "fuel_type" ? (e.car.fuel_type ? `Annonsen anger ${FUEL[e.car.fuel_type]}.` : "Drivmedlet framgår inte.") : r.field === "body_type" ? "Karossen skiljer sig från ditt önskemål." : "");
    out.push(`Önskemålet om ${LABEL[r.field]} ${s === "unknown" ? "kan inte kontrolleras" : "uppfylls inte"}. ${detail}`.trim());
  }
  if ((e.car.fuel_type === "electric" || e.car.fuel_type === "plug_in_hybrid") && fact(profile, "home_charging") === "unavailable")
    out.push("Bilen laddas med sladd, och du har sagt att laddmöjlighet hemma och på jobbet saknas.");
  return out;
}

function unverified(e: Evaluated, profile: Profile): string[] {
  return [...e.unknown.map(r => r.field === "min_seats"
      ? `Kravet på minst ${r.values[0]} sittplatser kan inte bekräftas: ${seatFact(e.car).replace(/^Annonsen anger /, "annonsen anger ").replace(/\.$/, "")}.`
      : `Kravet på ${LABEL[r.field]} kan inte bekräftas i annonsen.`), ...unverifiableNeeds(profile)];
}

export interface Card { listing: PublicCar; explanation: string; compromises: string[]; unverifiedRequirements: string[]; insights: Insights }

/** Most frequent exclusion reasons, for an honest "no matches" message. */
export function exclusionSummary(excluded: Excluded[]): string {
  const counts = new Map<string, number>();
  for (const x of excluded) for (const r of x.reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  return [...counts].filter(([r]) => r !== "rejected").sort((a, b) => b[1] - a[1]).slice(0, 2)
    .map(([r, n]) => `${LABEL[r]} (${n} ${n === 1 ? "bil" : "bilar"})`).join(" och ");
}

export function presentation(profile: Profile, inventory: Car[], hiddenIds: string[], toPublic: (c: Car) => Card["listing"]) {
  const result = evaluate(profile, inventory, hiddenIds);
  const cards: Card[] = result.shown.map(e => ({listing: toPublic(e.car), explanation: explanation(e, profile), compromises: compromises(e, profile), unverifiedRequirements: unverified(e, profile), insights: insights(e, profile)}));
  const limitations: string[] = [];
  const unknownSeats = result.shown.filter(e => e.unknown.some(r => r.field === "min_seats")).length;
  if (unknownSeats) limitations.push(`För ${unknownSeats} av bilarna går det inte att bekräfta antalet sittplatser; de visas som preliminära.`);
  if (result.shown.some(e => e.car.fuel_type === "electric" || e.car.fuel_type === "plug_in_hybrid")) limitations.push("Räckvidd och förbrukning finns inte i underlaget.");
  const km = fact(profile, "daily_distance_km");
  if (km && result.shown.length) limitations.push(`Din körsträcka på ${distanceText(Number(km))} om dagen används för råd, inte som filter – underlaget saknar räckvidd och förbrukning.`);
  return {result, cards, limitations};
}
