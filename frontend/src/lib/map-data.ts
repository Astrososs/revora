import { apiUrl, BILVAL_API_BASE_URL, LISTINGS_PATH, LISTINGS_TIMEOUT_MS } from "./bilval-config";
import { buildListingsUrl, ListingsError, type Listing, type ListingFilters } from "./listings";

/* ---------- What the map shows ---------- */

/**
 * Where a dealer has a car, resolved by the backend while preparing the dataset.
 * "city" is an approximate position and its label reads "Ungefärlig plats: …".
 */
export interface DealerLocation {
  precision: "address" | "city";
  lat: number;
  lon: number;
  label: string;
}

/** A workshop pin: the directory's own verified coordinates. */
export interface MapWorkshop {
  name: string;
  address: string;
  distanceText: string;
  bookingUrl: string;
  lat: number;
  lon: number;
}

export type MapPlace =
  | {
      kind: "dealer";
      key: string;
      lat: number;
      lon: number;
      label: string;
      approximate: boolean;
      cars: Listing[];
    }
  | {
      kind: "workshop";
      key: string;
      lat: number;
      lon: number;
      label: string;
      approximate: false;
      workshop: MapWorkshop;
    };

/** Sweden, generously: anything outside is treated as unlocated rather than drawn. */
const inSweden = (lat: number, lon: number) => lat >= 55 && lat <= 70 && lon >= 10 && lon <= 25;

/** A location from the API, or null when absent or malformed. Never guessed from other fields. */
export function parseDealerLocation(raw: unknown): DealerLocation | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  const lat = d["lat"],
    lon = d["lon"],
    label = d["label"],
    precision = d["precision"];
  if (
    typeof lat !== "number" ||
    typeof lon !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon)
  )
    return null;
  if (!inSweden(lat, lon) || typeof label !== "string" || !label.trim()) return null;
  if (precision === "address") return { precision, lat, lon, label: label.trim() };
  // An approximate position must say so; anything else is not shown.
  if (precision === "city" && label.startsWith("Ungefärlig plats: "))
    return { precision, lat, lon, label: label.trim() };
  return null;
}

/**
 * One marker per dealer location: cars at the same place share a marker and keep the
 * order they were given in (the list's or the shortlist's). Cars without a usable
 * location are counted in `missing`, never placed.
 */
export function dealerPlaces(cars: Listing[]): { places: MapPlace[]; missing: number } {
  const byKey = new Map<string, Extract<MapPlace, { kind: "dealer" }>>();
  let missing = 0;
  for (const car of cars) {
    const loc = parseDealerLocation(car.dealer_location);
    if (!loc) {
      missing += 1;
      continue;
    }
    const key = `dealer:${loc.precision}:${loc.lat.toFixed(5)},${loc.lon.toFixed(5)}`;
    const place = byKey.get(key);
    if (place) {
      if (!place.cars.some((c) => c.id === car.id)) place.cars.push(car);
    } else {
      byKey.set(key, {
        kind: "dealer",
        key,
        lat: loc.lat,
        lon: loc.lon,
        label: loc.label,
        approximate: loc.precision === "city",
        cars: [car],
      });
    }
  }
  return { places: [...byKey.values()], missing };
}

/** Workshop markers, only for results that carry verified coordinates. */
export function workshopPlaces(workshops: MapWorkshop[]): MapPlace[] {
  return workshops
    .filter((w) => inSweden(w.lat, w.lon))
    .map((w) => ({
      kind: "workshop",
      key: `workshop:${w.bookingUrl}`,
      lat: w.lat,
      lon: w.lon,
      label: w.name,
      approximate: false,
      workshop: w,
    }));
}

/** "3 bilar saknar känd plats …" — empty when nothing is missing. */
export function missingNote(missing: number): string {
  if (missing <= 0) return "";
  return missing === 1
    ? "1 bil saknar känd plats och visas inte på kartan."
    : `${missing} bilar saknar känd plats och visas inte på kartan.`;
}

/* ---------- Fetching the map for the current filters ---------- */

export interface ListingsMapResponse {
  items: Listing[];
  total: number;
  located: number;
  missing: number;
}

/** Same filters as the list, without paging: the map shows every matching car it can place. */
export function buildListingsMapUrl(
  filters: ListingFilters,
  baseUrl = BILVAL_API_BASE_URL,
): string {
  const listUrl = new URL(buildListingsUrl({ ...filters, page: undefined }, baseUrl));
  const url = new URL(apiUrl(`${LISTINGS_PATH}/map`, baseUrl));
  url.search = listUrl.search;
  return url.toString();
}

export async function fetchListingsMap(
  filters: ListingFilters,
  options: { signal?: AbortSignal; baseUrl?: string; fetchImpl?: typeof fetch } = {},
): Promise<ListingsMapResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LISTINGS_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort);
  try {
    let res: Response;
    try {
      res = await fetchImpl(buildListingsMapUrl(filters, options.baseUrl), {
        method: "GET",
        signal: controller.signal,
        credentials: "omit",
      });
    } catch (err) {
      if (options.signal?.aborted) throw err;
      throw new ListingsError("connection", "Kunde inte hämta kartan.");
    }
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (
      !res.ok ||
      !body ||
      !Array.isArray(body["items"]) ||
      typeof body["total"] !== "number" ||
      typeof body["missing"] !== "number"
    ) {
      throw new ListingsError("unavailable", "Kartan är inte tillgänglig just nu.", res.status);
    }
    return {
      items: body["items"] as Listing[],
      total: body["total"],
      located: Number(body["located"] ?? 0),
      missing: body["missing"],
    };
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", onAbort);
  }
}
