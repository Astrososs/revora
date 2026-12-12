import type { Patch } from "./understand";
import type { Field, Profile, Requirement } from "./types";

export const emptyProfile = (): Profile => ({requirements: [], facts: [], answered: []});

/** Apply one turn: a new statement about a field replaces the earlier one; untouched facts are kept. */
export function applyPatch(profile: Profile, patch: Patch): Profile {
  const touched = new Set<Field>([...patch.clear, ...patch.requirements.map(r => r.field)]);
  const incoming = new Map<string, Requirement>();
  for (const r of patch.requirements) incoming.set(`${r.field}:${r.priority}`, {field: r.field, values: [...new Set(r.values)], priority: r.priority});
  const requirements = [...profile.requirements.filter(r => !touched.has(r.field)), ...incoming.values()];
  const facts = [...profile.facts];
  for (const f of patch.facts) {
    const i = facts.findIndex(x => x.field === f.field);
    if (i >= 0) facts[i] = f; else facts.push(f);
  }
  const next: Profile = {requirements, facts, answered: [...new Set([...profile.answered, ...patch.answered])]};
  if (patch.unrestrictedBudget || profile.budgetMode === "unrestricted" && !requirements.some(r => r.field === "max_price_sek")) next.budgetMode = "unrestricted";
  return next;
}

export const signature = (p: Profile) => JSON.stringify({
  r: p.requirements.map(r => `${r.field}:${r.priority}:${[...r.values].sort().join("|")}`).sort(),
  f: p.facts.map(f => `${f.field}:${f.value}`).sort(), b: p.budgetMode ?? "",
});

export const fact = (p: Profile, field: string) => p.facts.find(f => f.field === field)?.value;
export const requirement = (p: Profile, field: Field) => p.requirements.find(r => r.field === field && r.priority === "essential")
  ?? p.requirements.find(r => r.field === field);

const kr = (n: number) => `${new Intl.NumberFormat("sv-SE").format(n).replace(/[  ]/g, " ")} kr`;
export const distanceText = (km: number) => km % 10 === 0 ? `${km / 10} mil` : `${km} km`;
const FUEL: Record<string, string> = {petrol: "bensin", diesel: "diesel", hybrid: "hybrid", plug_in_hybrid: "laddhybrid", electric: "el"};
const BODY: Record<string, string> = {estate: "kombi", suv: "SUV", sedan: "sedan", hatchback: "halvkombi", coupe: "coupé", convertible: "cabriolet", mpv: "minibuss", van: "transportbil", pickup: "pickup"};
const USE: Record<string, string> = {commute: "pendling", family: "familjens vardag", short: "mest korta turer", mixed: "blandad körning"};
const CHARGING: Record<string, string> = {home: "Ni kan ladda hemma.", work: "Ni kan ladda på jobbet.", both: "Ni kan ladda både hemma och på jobbet.", unavailable: "Ni kan inte ladda hemma eller på jobbet."};
const or = (values: string[]) => values.length > 1 ? `${values.slice(0, -1).join(", ")} eller ${values.at(-1)}` : values[0];
const tag = (r: Requirement) => r.priority === "essential" ? "krav" : "önskemål";

/** The customer's needs in plain Swedish, one line each, for approval. */
export function summaryLines(p: Profile): string[] {
  const lines: string[] = [];
  const use = fact(p, "driving_pattern"), kids = fact(p, "children"), people = fact(p, "passengers");
  const km = fact(p, "daily_distance_km"), charging = fact(p, "home_charging");
  if (use) lines.push(`Bilen ska främst användas till ${USE[use] ?? use}.`);
  // An explicit zero is stated; an unknown child count is simply not mentioned.
  if (kids !== undefined) lines.push(kids === "0" ? "Ni har inga barn." : `Ni har ${kids === "1" ? "ett barn" : `${kids} barn`}.`);
  if (people) lines.push(`Den ska rymma ${people} personer inklusive föraren.`);
  if (km) lines.push(`Ni kör ungefär ${distanceText(Number(km))} om dagen.`);
  if (charging) lines.push(CHARGING[charging] ?? "");
  for (const r of p.requirements) {
    const v = r.values;
    switch (r.field) {
      case "max_price_sek": lines.push(`Högst ${kr(Number(v[0]))} (${tag(r)}).`); break;
      case "min_seats": lines.push(`Minst ${v[0]} sittplatser inklusive föraren (${tag(r)}).`); break;
      case "towbar_fitted": lines.push(v[0] === "true" ? `Monterad dragkrok (${tag(r)}).` : `Utan dragkrok (${tag(r)}).`); break;
      case "drivetrain": lines.push(`Fyrhjulsdrift (${tag(r)}).`); break;
      case "fuel_type": lines.push(v.length === 4 ? `Inte ${["petrol", "diesel", "hybrid", "plug_in_hybrid", "electric"].filter(f => !v.includes(f)).map(f => FUEL[f]).join("")} (${tag(r)}).` : `Drivmedel: ${or(v.map(f => FUEL[f] ?? f))} (${tag(r)}).`); break;
      case "transmission": lines.push(`${v[0] === "automatic" ? "Automat" : "Manuell växellåda"} (${tag(r)}).`); break;
      case "body_type": lines.push(`Kaross: ${or(v.map(b => BODY[b] ?? b))} (${tag(r)}).`); break;
      case "max_mileage_km": lines.push(`Högst ${new Intl.NumberFormat("sv-SE").format(Number(v[0]) / 10).replace(/[  ]/g, " ")} mil på mätaren (${tag(r)}).`); break;
      case "min_year": lines.push(`Årsmodell ${v[0]} eller nyare (${tag(r)}).`); break;
    }
  }
  if (p.budgetMode === "unrestricted") lines.push("Inget budgettak.");
  return lines.filter(Boolean);
}

export { kr, FUEL, BODY };
