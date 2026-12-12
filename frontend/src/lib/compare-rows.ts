import {
  bodyLabel,
  DRIVETRAIN_LABELS,
  formatMileageMil,
  fuelLabel,
  priceView,
  transmissionLabel,
  type Listing,
} from "./listings";

/**
 * The factual rows of a comparison, from listing fields only. A cell is null when the listing does
 * not state the value (shown as "Uppgift saknas"); a row "differs" only when at least two cars
 * state values and those values are not all the same. Nothing is ranked or judged here.
 */
export interface CompareRow {
  key: string;
  label: string;
  cells: (string | null)[];
  differs: boolean;
}

export const UNKNOWN = "Uppgift saknas";

const known = (v: unknown) => v !== null && v !== undefined && v !== "";
const loose = (car: Listing) => car as Listing & { seats_include_driver?: boolean | null };

function seats(car: Listing): string | null {
  const n = car.seats_count;
  if (typeof n !== "number") return null;
  return loose(car).seats_include_driver === true ? `${n} (inklusive föraren)` : `${n}`;
}

function towbar(car: Listing): string | null {
  return car.towbar_fitted === true ? "Ja, monterad" : car.towbar_fitted === false ? "Nej" : null;
}

/** The price as the card shows it, for spotting differences (the cell itself renders CarPrice). */
export function priceKey(car: Listing): string {
  const v = priceView(car);
  return v.kind === "total" ? `total:${v.totalSek}` : v.kind === "vat_unclear" ? `unclear:${v.advertisedSek}` : `plain:${v.advertisedSek}`;
}

/** `null` marks a car whose saved record could not be read: its cells are null and never compared. */
export function compareRows(cars: (Listing | null)[]): CompareRow[] {
  const row = (key: string, label: string, value: (c: Listing) => string | null): CompareRow => {
    const cells = cars.map((c) => {
      const v = c ? value(c) : null;
      return known(v) ? (v as string) : null;
    });
    const stated = cells.filter((c): c is string => c !== null);
    return { key, label, cells, differs: stated.length >= 2 && new Set(stated).size > 1 };
  };
  return [
    // A variant that already starts with the model name replaces it ("Polo 1.2 TSI", not "Polo Polo 1.2 TSI").
    row("model", "Modell", (c) => [c.make, c.variant?.startsWith(c.model) ? c.variant : [c.model, c.variant].filter(Boolean).join(" ")].join(" ")),
    row("year", "Årsmodell", (c) => (typeof c.year === "number" ? String(c.year) : null)),
    row("mileage", "Miltal", (c) => (typeof c.mileage_km === "number" ? formatMileageMil(c.mileage_km) : null)),
    row("fuel", "Bränsle", (c) => (c.fuel_type ? fuelLabel(c.fuel_type) : null)),
    row("gearbox", "Växellåda", (c) => (c.transmission ? transmissionLabel(c.transmission) : null)),
    row("body", "Kaross", (c) => bodyLabel(c.body_type)),
    row("drive", "Drivning", (c) => (c.drivetrain ? (DRIVETRAIN_LABELS[c.drivetrain] ?? null) : null)),
    row("seats", "Sittplatser", seats),
    row("towbar", "Monterad dragkrok", towbar),
    row("dealer", "Handlare", (c) => c.dealer_name ?? null),
    row("location", "Ort", (c) => c.location ?? null),
  ];
}

/** Whether the prices, as shown, differ (a total, an unconfirmed price and a plain price never match). */
export function pricesDiffer(cars: (Listing | null)[]): boolean {
  return new Set(cars.filter((c): c is Listing => c !== null).map(priceKey)).size > 1;
}
