import type { Car, Profile, Requirement } from "./types";
import { budgetPrice, matchingRequirements, status, unverifiableNeeds, type Evaluated } from "./match";
import { BODY, distanceText, fact, FUEL, kr } from "./profile";

/**
 * Personal pros, trade-offs and open checks for one recommended car. Every point compares a
 * listing field with the confirmed profile; nothing is inferred from the model, body type or
 * fuel type (no reliability, safety, child-seat fit, luggage, economy, running costs or value).
 * Only cars that already passed matching get here, so an essential requirement is never a
 * trade-off: it is either satisfied (a pro) or unknown (a check).
 */
export interface Insights {
  /** "Fördelar för dig": at most 3. */
  pros: string[];
  /** "Att tänka på": at most 2, only preferences the listing contradicts and stated situations. */
  considerations: string[];
  /** "Behöver kontrolleras": missing information, never presented as a disadvantage. */
  checks: string[];
}

const GEAR: Record<string, string> = {automatic: "automat", manual: "manuell växellåda"};
const CHARGE_PLACE: Record<string, string> = {home: "hemma", work: "på jobbet", both: "hemma och på jobbet"};
const plugIn = (car: Car) => car.fuel_type === "electric" || car.fuel_type === "plug_in_hybrid";
const plugInName = (car: Car) => car.fuel_type === "electric" ? "elbilen" : "laddhybriden";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const mil = (km: number) => `${new Intl.NumberFormat("sv-SE").format(Math.round(km / 10)).replace(/[  ]/g, " ")} mil`;
const list = (values: string[]) => values.length > 1 ? `${values.slice(0, -1).join(", ")} eller ${values.at(-1)}` : values[0] ?? "";
const fuelList = (values: string[]) => list(values.map(v => FUEL[v] ?? v));
const bodyList = (values: string[]) => list(values.map(v => BODY[v] ?? v));
const ALL_FUELS = ["petrol", "diesel", "hybrid", "plug_in_hybrid", "electric"];

/** "som du kräver" / "som du önskade"; a seat need derived from the passenger count is "ditt behov". */
const wish = (r: Requirement) => r.priority === "essential" ? "som du kräver" : "som du önskade";

function seatsBasis(car: Car): "total" | "excluding_driver" | "unstated" {
  if (car.seats_count_basis === "total_seating_positions" || car.seats_include_driver === true) return "total";
  return car.seats_include_driver === false ? "excluding_driver" : "unstated";
}

function satisfiedPoint(car: Car, r: Requirement, derived: boolean): string | undefined {
  const v = r.values;
  switch (r.field) {
    case "min_seats": {
      const n = car.seats_count!, min = Number(v[0]);
      const need = derived ? `räcker för ${min} personer inklusive föraren` : `uppfyller ditt ${r.priority === "essential" ? "krav" : "önskemål"} på minst ${min}`;
      const basis = seatsBasis(car);
      if (basis === "total") return `${n} sittplatser ${need}.`;
      if (basis === "excluding_driver") return `${n} platser utöver föraren ${need}.`;
      return `Annonsen anger ${n} sittplatser, vilket ${need} även om föraren räknas in.`;
    }
    case "max_price_sek": {
      const margin = Number(v[0]) - budgetPrice(car)!;
      const what = car.buyer_fee_sek ? "Priset inklusive förmedlingsavgift" : "Priset";
      return margin > 0 ? `${what} är ${kr(margin)} under din högsta budget.` : `${what} ligger precis på din högsta budget.`;
    }
    case "transmission": return `${cap(GEAR[car.transmission!] ?? car.transmission!)}, ${wish(r)}.`;
    case "fuel_type": {
      const own = FUEL[car.fuel_type!] ?? car.fuel_type!;
      // A "not diesel" requirement is stored as every other fuel.
      if (v.length >= ALL_FUELS.length - 1 && v.length < ALL_FUELS.length) return `${cap(own)}, inte ${fuelList(ALL_FUELS.filter(f => !v.includes(f)))}, ${wish(r)}.`;
      return `${cap(own)}, ${wish(r)}.`;
    }
    case "drivetrain": return `Fyrhjulsdrift enligt annonsen, ${wish(r)}.`;
    case "towbar_fitted": return v[0] === "true" ? `Monterad dragkrok enligt annonsen, ${wish(r)}.` : `Utan dragkrok, ${wish(r)}.`;
    case "body_type": return `${cap(BODY[car.body_type!] ?? car.body_type!)}, ${wish(r)}.`;
    case "max_mileage_km": return `Har gått ${mil(car.mileage_km!)}, inom din gräns på ${mil(Number(v[0]))}.`;
    case "min_year": return `Årsmodell ${car.year}, inom ${r.priority === "essential" ? "ditt krav" : "ditt önskemål"} på ${v[0]} eller nyare.`;
  }
}

/** Only for preferences: an essential requirement the listing contradicts never reaches a card. */
function contradictedPreference(car: Car, r: Requirement): string | undefined {
  const v = r.values;
  switch (r.field) {
    case "transmission": return `${cap(GEAR[car.transmission!] ?? car.transmission!)}, medan du helst vill ha ${GEAR[v[0]] ?? v[0]}.`;
    case "fuel_type": return `${cap(FUEL[car.fuel_type!] ?? car.fuel_type!)}, medan du helst vill ha ${fuelList(v)}.`;
    case "drivetrain": return "Tvåhjulsdrift enligt annonsen, medan du helst vill ha fyrhjulsdrift.";
    case "towbar_fitted":
      if (v[0] === "true") return `Ingen monterad dragkrok enligt annonsen${car.towbar_retrofit_available ? ", men annonsen anger att en kan eftermonteras" : ""}, medan du önskade dragkrok.`;
      return "Monterad dragkrok, medan du helst ville ha en bil utan.";
    case "body_type": return `${cap(BODY[car.body_type!] ?? car.body_type!)}, medan du helst vill ha ${bodyList(v)}.`;
    case "min_seats": return `${car.seats_count} sittplatser enligt annonsen, färre än de ${v[0]} du önskade.`;
    case "max_mileage_km": return `Har gått ${mil(car.mileage_km!)}, mer än de ${mil(Number(v[0]))} du helst ville hålla dig under.`;
    case "min_year": return `Årsmodell ${car.year}, äldre än ${v[0]} som du helst ville ha.`;
    case "max_price_sek": return `${car.buyer_fee_sek ? "Priset inklusive förmedlingsavgift" : "Priset"} är ${kr(budgetPrice(car)! - Number(v[0]))} över budgeten du helst ville hålla.`;
  }
}

function unknownPoint(car: Car, r: Requirement): string {
  const need = r.priority === "essential" ? "ditt krav" : "ditt önskemål";
  switch (r.field) {
    case "min_seats":
      return car.seats_count === null ? `Antal sittplatser framgår inte av annonsen – kontrollera ${need} på minst ${r.values[0]}.`
        : `Annonsen anger ${car.seats_count} sittplatser men inte om föraren räknas – kontrollera ${need} på minst ${r.values[0]}.`;
    case "max_price_sek": return car.price_sek === null ? "Priset framgår inte av annonsen."
      : car.price_type === "fixed_vat_unclear" ? "Annonsen anger inte om priset är inklusive moms – kontrollera slutpriset mot din budget."
      : "Priset anges inte som fast pris i annonsen – kontrollera slutpriset mot din budget.";
    case "towbar_fitted": return `Om bilen har monterad dragkrok framgår inte av annonsen (${need}).`;
    case "drivetrain": return `Drivningen framgår inte av annonsen (${need} på fyrhjulsdrift).`;
    case "transmission": return `Växellådan framgår inte av annonsen (${need}).`;
    case "fuel_type": return `Drivmedlet framgår inte av annonsen (${need}).`;
    case "body_type": return `Karossen framgår inte av annonsen (${need}).`;
    case "max_mileage_km": return `Mätarställningen framgår inte av annonsen (${need}).`;
    case "min_year": return `Årsmodellen framgår inte av annonsen (${need}).`;
  }
}

export function insights(e: Evaluated, profile: Profile): Insights {
  const car = e.car;
  const stated = new Set(profile.requirements);
  const pros: {rank: number; text: string}[] = [], considerations: string[] = [], checks: string[] = [];
  // Order of relevance: what the customer requires, then budget room, then wishes.
  const RANK: Record<string, number> = {min_seats: 0, max_price_sek: 1, transmission: 2, fuel_type: 2, drivetrain: 2, towbar_fitted: 2, body_type: 3, min_year: 3, max_mileage_km: 3};
  for (const r of matchingRequirements(profile)) {
    const s = status(car, r);
    if (s === "satisfied") {
      const text = satisfiedPoint(car, r, !stated.has(r));
      if (text) pros.push({rank: RANK[r.field] + (r.priority === "preference" ? 10 : 0), text});
    } else if (s === "contradicted" && r.priority === "preference") {
      const text = contradictedPreference(car, r);
      if (text) considerations.push(text);
    } else if (s === "unknown") {
      checks.push(unknownPoint(car, r));
    }
  }
  const charging = fact(profile, "home_charging"), km = fact(profile, "daily_distance_km");
  if (plugIn(car) && charging && charging !== "unavailable") {
    // After the customer's own requirements and wishes: a situation, not something they asked for.
    pros.push({rank: 20, text: `Du kan ladda ${CHARGE_PLACE[charging]}, så ${plugInName(car)} kan laddas i vardagen.`});
  }
  if (plugIn(car) && charging === "unavailable") considerations.push(`${cap(plugInName(car))} laddas med sladd, och du har sagt att du inte kan ladda hemma eller på jobbet.`);
  // Home charging never shows that the range suits the customer's driving.
  if (plugIn(car) && (charging || km)) checks.push(`Räckvidden framgår inte av annonsen${km ? ` – kontrollera att den räcker för cirka ${distanceText(Number(km))} om dagen` : ""}.`);
  checks.push(...unverifiableNeeds(profile));
  return {
    pros: pros.sort((a, b) => a.rank - b.rank).slice(0, 3).map(p => p.text),
    considerations: considerations.slice(0, 2),
    checks: [...new Set(checks)],
  };
}
