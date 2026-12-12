import type { Ask, AskKey } from "./understand";
import type { Profile, Topic } from "./types";
import { fact, requirement } from "./profile";

/** One question per turn. `questionDetails` text always equals the question. */
export interface Option { label: string; answer?: string }
export interface QuestionDetail { text: string; groups: {label?: string; options: Option[]; cityInput?: {label: string; placeholder?: string}}[] }

export function questionText(ask: Ask): string {
  const n = ask.n ?? 0;
  const texts: Record<AskKey, string> = {
    use: "Vad ska bilen främst användas till?",
    space: "Hur många ska få plats i bilen, inklusive föraren?",
    driving: "Ungefär hur långt kör ni en vanlig vardag?",
    driving_unit: `Menar du ${n} mil eller ${n} km om dagen?`,
    charging: "Kan du ladda bilen hemma eller på jobbet?",
    budget: "Vad vill du som mest lägga på bilen?",
    seat_priority: `Är minst ${n} sittplatser ett krav eller ett önskemål?`,
    approval: "Ska jag ta fram förslag utifrån det här?",
    change: "Vad vill du ändra?",
    feedback: "Vad kändes fel med förslagen?",
    feedback_text: "Berätta gärna med egna ord vad som inte passade.",
    gearbox: "Vilken växellåda vill du ha?",
    min_year: "Hur ny bör bilen vara, som äldst?",
    checklist_car: "Vilken av bilarna vill du ha en checklista för?",
    workshop_location: "Vilket postnummer vill du söka nära?",
    problem: "Vad var det som inte blev rätt?",
  };
  return texts[ask.key];
}

const options: Partial<Record<AskKey, (ask: Ask) => Option[]>> = {
  use: () => [{label: "Pendling"}, {label: "Familjens vardag"}, {label: "Mest korta turer"}, {label: "Blandad körning"}],
  space: () => [2, 4, 5, 7].map(n => ({label: `${n} personer`, answer: `Vi är ${n} personer inklusive föraren.`})),
  driving: () => [2, 5, 10].map(n => ({label: `Cirka ${n} mil`, answer: `Vi kör cirka ${n} mil om dagen.`})).concat([{label: "Det varierar mycket", answer: "Det varierar mycket."}]),
  driving_unit: () => [{label: "mil"}, {label: "km"}],
  charging: () => [{label: "Hemma", answer: "Jag kan ladda hemma."}, {label: "På jobbet", answer: "Jag kan ladda på jobbet."},
    {label: "Både hemma och på jobbet", answer: "Jag kan ladda både hemma och på jobbet."}, {label: "Ingen laddmöjlighet", answer: "Jag kan inte ladda hemma eller på jobbet."}],
  budget: () => [150_000, 250_000, 350_000].map(n => ({label: `Upp till ${new Intl.NumberFormat("sv-SE").format(n).replace(/[  ]/g, " ")} kr`, answer: `Min högsta budget är ${n} kr.`}))
    .concat([{label: "Inget budgettak", answer: "Jag har inget budgettak."}]),
  seat_priority: () => [{label: "Ett krav"}, {label: "Ett önskemål"}],
  approval: () => [{label: "Ja, visa förslag"}, {label: "Jag vill ändra något"}, {label: "Hjälp mig välja först"}],
  change: () => [{label: "Budget"}, {label: "Antal personer"}, {label: "Körsträcka"}, {label: "Laddning"}, {label: "Växellåda"}],
  feedback: () => [{label: "För dyra"}, {label: "Fel växellåda"}, {label: "För gamla eller för långt körda"}, {label: "Fel storlek"}, {label: "Något annat"}],
  gearbox: () => [{label: "Automat", answer: "Den ska ha automat."}, {label: "Manuell", answer: "Den ska ha manuell växellåda."}],
  min_year: () => [2016, 2018, 2020, 2022].map(y => ({label: `Från ${y}`, answer: `Från årsmodell ${y}.`})),
  checklist_car: ask => [...(ask.choices ?? []), {label: "Inte nu"}],
};

export function questionDetail(ask: Ask): QuestionDetail | null {
  // Optional and free-form: a postcode or an area, or skip.
  if (ask.key === "workshop_location") return {text: questionText(ask), groups: [{options: [{label: "Inte nu"}],
    cityInput: {label: "Postnummer eller område", placeholder: "t.ex. 114 35 eller Solna"}}]};
  const list = options[ask.key]?.(ask);
  return list?.length ? {text: questionText(ask), groups: [{options: list}]} : null;
}

/** Which "change" chip maps to which question. */
export function changeTarget(message: string): AskKey | undefined {
  const t = message.toLocaleLowerCase("sv-SE");
  if (/budget|pris/.test(t)) return "budget";
  if (/person|plats|säten|sittplats/.test(t)) return "space";
  if (/körsträck|mil|km/.test(t)) return "driving";
  if (/ladd/.test(t)) return "charging";
  if (/växellåd|automat|manuell/.test(t)) return "gearbox";
  if (/årsmodell|ålder|ny/.test(t)) return "min_year";
}

/** The next relevant topic, in a natural adviser order. Answered or declined topics are never asked again. */
export function nextTopic(p: Profile): Ask | undefined {
  const asked = (t: Topic) => p.answered.includes(t);
  const family = Number(fact(p, "children") ?? 0) > 0 || fact(p, "driving_pattern") === "family";
  if (!asked("use") && !fact(p, "driving_pattern")) return {key: "use"};
  if (family && !asked("space") && !fact(p, "passengers") && !requirement(p, "min_seats")) return {key: "space"};
  if (!asked("driving") && !fact(p, "daily_distance_km")) return {key: "driving"};
  const fuel = requirement(p, "fuel_type");
  const chargeable = !fuel || fuel.priority === "preference" || fuel.values.some(v => v === "electric" || v === "plug_in_hybrid");
  if (chargeable && !asked("charging") && !fact(p, "home_charging")) return {key: "charging"};
  if (!asked("budget") && !requirement(p, "max_price_sek") && p.budgetMode !== "unrestricted") return {key: "budget"};
}
