import type { Car, Profile } from "./types";
import { fact } from "./profile";
import { matchingRequirements } from "./match";
import { seatFact } from "./present";

/**
 * "Nästa steg inför köpet": a short viewing checklist for one recommended car.
 * Built only from the car's captured listing facts and the customer's own profile.
 * General advice and model-specific information are separate; Bilval has no
 * verified model-specific fault data, so it never names faults, and it never
 * claims that anyone has inspected the car.
 */
export interface Checklist {
  car: {id: string; title: string; make: string; model: string; year: number | null};
  sections: {title: string; items: string[]}[];
  note: string;
}

const mil = (km: number) => `${new Intl.NumberFormat("sv-SE").format(Math.round(km / 10)).replace(/[  ]/g, " ")} mil`;
const FUEL: Record<string, string> = {petrol: "bensin", diesel: "diesel", hybrid: "hybrid", plug_in_hybrid: "laddhybrid", electric: "el"};

function listingFacts(car: Car): string[] {
  const out: string[] = [];
  if (car.year !== null || car.mileage_km !== null) out.push(`${[car.year !== null ? `Årsmodell ${car.year}` : "", car.mileage_km !== null ? `mätarställning ${mil(car.mileage_km)}` : ""].filter(Boolean).join(", ")} – stämmer det med bilen och servicehistoriken?`);
  if (car.fuel_type || car.transmission) out.push(`Annonsen anger ${[car.fuel_type ? FUEL[car.fuel_type] : "", car.transmission === "automatic" ? "automat" : car.transmission === "manual" ? "manuell växellåda" : ""].filter(Boolean).join(" och ")}.`);
  out.push(seatFact(car));
  if (car.towbar_fitted === true) out.push("Annonsen anger monterad dragkrok.");
  else if (car.towbar_fitted === false) out.push(car.towbar_retrofit_available ? "Annonsen anger ingen monterad dragkrok, men att en kan eftermonteras." : "Annonsen anger att dragkrok saknas.");
  else out.push("Om bilen har dragkrok framgår inte av annonsen.");
  if (car.drivetrain) out.push(car.drivetrain === "four_wheel_drive" ? "Annonsen anger fyrhjulsdrift." : "Annonsen anger tvåhjulsdrift.");
  return out;
}

const GENERAL = [
  "Servicehistorik: be att få se servicebok eller digital historik och fråga när senaste service gjordes och vad som byttes.",
  "Däck: kontrollera mönsterdjup och jämnt slitage. Lagkravet är minst 1,6 mm för sommardäck och minst 3 mm för vinterdäck under vinterperioden.",
  "Synliga skador: gå runt bilen i dagsljus och titta efter rost, bucklor, lackskillnader och stenskott i vindrutan.",
  "Varningslampor: alla lampor ska tändas vid start och sedan slockna. Lyser någon kvar – fråga varför.",
  "Provkörning: starta helst bilen kall, och kontrollera bromsar, styrning, växlingar och ovanliga ljud på både stads- och landsväg.",
  "Fordonsuppgifter: kontrollera senaste besiktning och om bilen har körförbud hos Transportstyrelsen.",
];

function byFuelAndEquipment(car: Car): string[] {
  const out: string[] = [];
  if (car.fuel_type === "electric") out.push("Elbil: fråga efter en rapport om batteriets skick och vad som gäller för batterigarantin.", "Kontrollera att laddkabel medföljer och prova att ladda om det går.");
  if (car.fuel_type === "plug_in_hybrid") out.push("Laddhybrid: prova att köra på både el och bränsle, och fråga om batteriets skick.", "Kontrollera att laddkabel medföljer.");
  if (car.fuel_type === "hybrid") out.push("Hybrid: fråga om hybridsystemet har servats enligt tillverkarens schema.");
  if (car.fuel_type === "diesel") out.push("Diesel: fråga om partikelfiltret och hur bilen har körts – mycket korta turer kan påverka det.");
  if (car.transmission === "manual") out.push("Manuell växellåda: känn efter att kopplingen inte slirar och att alla växlar går i mjukt.");
  if (car.transmission === "automatic") out.push("Automat: kontrollera att växlingarna är mjuka och att bilen inte rycker när den växlar.");
  if (car.drivetrain === "four_wheel_drive") out.push("Fyrhjulsdrift: fråga om fyrhjulsdriften har servats enligt tillverkarens schema.");
  if (car.towbar_fitted === true) out.push("Dragkrok: kontrollera att den sitter fast, att elkontakten fungerar och om den är fast eller avtagbar.");
  return out;
}

function forTheCustomer(car: Car, profile: Profile): string[] {
  const out: string[] = [];
  const children = Number(fact(profile, "children") ?? 0);
  if (children > 0) {
    out.push("Ta med era egna barnstolar och prova att montera dem på de platser ni tänkt använda – Bilval kan inte verifiera passformen.");
    out.push("Ta med eller mät det ni brukar packa, till exempel barnvagn eller resväskor, och prova i bagageutrymmet.");
  } else if (fact(profile, "driving_pattern") === "family") {
    out.push("Ta med eller mät det ni brukar packa och prova i bagageutrymmet.");
  }
  const reqs = matchingRequirements(profile);
  const seats = reqs.find(r => r.field === "min_seats");
  if (seats) out.push(`Ni behöver minst ${seats.values[0]} sittplatser: räkna platserna och sitt i dem, även i baksätet.`);
  const towbar = reqs.find(r => r.field === "towbar_fitted" && r.values[0] === "true");
  if (towbar) {
    if (car.towbar_fitted !== true) out.push("Ni vill ha monterad dragkrok, men annonsen bekräftar det inte – kontrollera på plats.");
    out.push("Kontrollera bilens högsta tillåtna släpvagnsvikt i registreringsbeviset eller hos Transportstyrelsen, och att ditt körkort räcker för ekipaget.");
  }
  const charging = fact(profile, "home_charging");
  if ((car.fuel_type === "electric" || car.fuel_type === "plug_in_hybrid") && charging && charging !== "unavailable")
    out.push("Fråga vilken laddkontakt och laddeffekt bilen har, så att den passar där ni tänkt ladda.");
  if ((car.fuel_type === "electric" || car.fuel_type === "plug_in_hybrid") && charging === "unavailable")
    out.push("Ni har sagt att ni inte kan ladda hemma eller på jobbet – fundera på var bilen ska laddas.");
  out.push("Priset och att bilen finns kvar måste bekräftas med handlaren.");
  return out;
}

export function buildChecklist(car: Car, profile: Profile): Checklist {
  const name = `${car.make} ${car.model}${car.year !== null ? ` (${car.year})` : ""}`;
  return {
    car: {id: car.id, title: car.title, make: car.make, model: car.model, year: car.year},
    sections: [
      {title: "Annonsuppgifter att bekräfta på plats", items: listingFacts(car)},
      {title: "Allmänna råd för begagnade bilar", items: GENERAL},
      {title: "Utifrån drivmedel och utrustning i annonsen", items: byFuelAndEquipment(car)},
      {title: "Utifrån era behov", items: forTheCustomer(car, profile)},
      {title: "Modellspecifikt", items: [`Bilval har ingen verifierad modellspecifik information om ${name} och listar därför inga kända fel. Fråga handlaren eller en verkstad om just den här modellens vanliga svagheter.`]},
    ].filter(s => s.items.length > 0),
    note: "Bilval har inte inspekterat bilen. Checklistan är allmänna råd utifrån annonsuppgifterna och det du har berättat.",
  };
}
