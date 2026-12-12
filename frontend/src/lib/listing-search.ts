import {
  FUEL_VALUES,
  TRANSMISSION_VALUES,
  type FuelType,
  type ListingFilters,
  type Transmission,
} from "./listings";

/** Parse untrusted URL search params into filters the API accepts. */
export function parseListingSearch(raw: Record<string, unknown>): ListingFilters {
  const out: ListingFilters = {};

  if (typeof raw["q"] === "string" && raw["q"].trim()) out.q = raw["q"].trim().slice(0, 100);

  if (typeof raw["fuel"] === "string" && FUEL_VALUES.includes(raw["fuel"] as FuelType))
    out.fuel = raw["fuel"] as FuelType;

  if (
    typeof raw["transmission"] === "string" &&
    TRANSMISSION_VALUES.includes(raw["transmission"] as Transmission)
  )
    out.transmission = raw["transmission"] as Transmission;

  const positiveInt = (v: unknown): number | undefined => {
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined;
  };

  const maxPrice = positiveInt(raw["max_price"]);
  if (maxPrice) out.max_price = maxPrice;
  const maxMil = positiveInt(raw["max_mil"]);
  if (maxMil) out.max_mil = maxMil;
  const page = positiveInt(raw["page"]);
  if (page && page > 1) out.page = page;

  return out;
}

export const MAX_PRICE_OPTIONS = [150000, 200000, 250000, 300000, 400000];
export const MAX_MIL_OPTIONS = [3000, 5000, 7500, 10000, 15000];
