import { apiUrl, BILVAL_API_BASE_URL, LISTINGS_PATH, LISTINGS_TIMEOUT_MS } from "./bilval-config";
import { parseRetryAfter, readJson, safeApiMessage } from "./http-errors";

/* ---------- Types (mirrors the API response) ---------- */

export type FuelType = "petrol" | "diesel" | "hybrid" | "plug_in_hybrid" | "electric";
export type Transmission = "automatic" | "manual";

export interface Listing {
  id: string;
  make: string;
  model: string;
  variant: string | null;
  title: string;
  year: number;
  price_sek: number;
  mileage_km: number;
  fuel_type: string;
  transmission: string;
  body_type: string | null;
  dealer_name: string | null;
  location: string | null;
  /** Only on AI matches/candidates. Absent or null = unknown; never derived from the name. */
  drivetrain?: string | null;
  /** Source-declared equipment; absent or null = unknown. */
  seats_count?: number | null;
  towbar_fitted?: boolean | null;
  is_demo: boolean;
  image_urls: string[];
  /** Dealer location resolved by the backend; absent or null = cannot be placed on the map. */
  dealer_location?: unknown;
  /** The dealer's own advert, exactly as captured; never constructed by the frontend. */
  source_url?: string | null | undefined;
  /** "listing_removed" / "identity_mismatch" = the advert was found removed or redirected. */
  photo_status?: string | null | undefined;
  /** The backend's structured price facts; read only through parsePricing. */
  pricing?: unknown;
}

/* ---------- Price facts ---------- */

export interface PriceFee {
  label: string;
  amountSek: number;
}

/** What the page may say about a car's price, from the backend's structured fields only. */
export type PriceView =
  /** A mandatory fee is known: the total is what the buyer pays; price + fees is the breakdown. */
  | { kind: "total"; totalSek: number; advertisedSek: number; fees: PriceFee[] }
  /** The advert does not say whether the price includes VAT: shown, but not confirmed. */
  | { kind: "vat_unclear"; advertisedSek: number }
  /** The advertised price as before (no fee recorded, no VAT doubt). */
  | { kind: "plain"; advertisedSek: number };

const wholeSek = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/**
 * Reads `pricing` defensively. A total is shown only when the backend states it, every fee has a
 * label and amount, and the total equals the advertised price plus the fees: a missing or
 * inconsistent fee never becomes zero, it falls back to the advertised price alone.
 */
export function priceView(car: Pick<Listing, "price_sek" | "pricing">): PriceView {
  const raw = car.pricing;
  const plain: PriceView = { kind: "plain", advertisedSek: car.price_sek };
  if (!raw || typeof raw !== "object") return plain;
  const p = raw as Record<string, unknown>;
  if (p["advertised_sek"] !== car.price_sek) return plain;
  if (p["vat"] === "unclear") return { kind: "vat_unclear", advertisedSek: car.price_sek };
  const fees: PriceFee[] = [];
  for (const f of Array.isArray(p["fees"]) ? p["fees"] : []) {
    const fee = f as Record<string, unknown>;
    const label = typeof fee["label"] === "string" ? fee["label"].trim() : "";
    if (!label || label.length > 60 || !wholeSek(fee["amount_sek"])) return plain;
    fees.push({ label, amountSek: fee["amount_sek"] });
  }
  const total = p["total_sek"];
  if (p["fee_status"] === "known" && fees.length && p["confirmed"] === true && wholeSek(total)
    && total === car.price_sek + fees.reduce((sum, f) => sum + f.amountSek, 0)) {
    return { kind: "total", totalSek: total, advertisedSek: car.price_sek, fees };
  }
  return plain;
}

/** The amount to hold against a budget ceiling: the total when one is known, else the advertised price. */
export function comparablePriceSek(car: Pick<Listing, "price_sek" | "pricing">): number {
  const view = priceView(car);
  return view.kind === "total" ? view.totalSek : view.advertisedSek;
}

/* ---------- Link to the dealer's advert ---------- */

/** Statuses the backend sets when the advert was found removed, redirected or replaced. */
const GONE_STATUSES = new Set(["listing_removed", "identity_mismatch"]);

export type ListingLink = { kind: "link"; href: string } | { kind: "removed" } | { kind: "missing" };

/**
 * The listing's own source_url, only when it is a valid http(s) URL. A listing already known to be
 * removed or redirected never offers a link that would suggest it is still for sale.
 */
export function listingLink(car: Pick<Listing, "source_url" | "photo_status">): ListingLink {
  if (car.photo_status && GONE_STATUSES.has(car.photo_status)) return { kind: "removed" };
  const raw = typeof car.source_url === "string" ? car.source_url.trim() : "";
  if (!raw) return { kind: "missing" };
  try {
    const url = new URL(raw);
    if ((url.protocol === "https:" || url.protocol === "http:") && url.hostname) return { kind: "link", href: url.href };
  } catch {
    /* not a URL */
  }
  return { kind: "missing" };
}

/** The dealer's advert URL, or null; same rule as `listingLink` (removed adverts get none). */
export function advertUrl(car: Pick<Listing, "source_url" | "photo_status"> | { source_url?: string | null | undefined }): string | null {
  const link = listingLink(car);
  return link.kind === "link" ? link.href : null;
}

export interface ListingsResponse {
  page: number;
  total: number;
  totalPages: number;
  items: Listing[];
  /** Optional data notice from the backend, e.g. that prices must be confirmed. */
  notice?: string | undefined;
}

/** Filters supported by the API. */
export interface ListingFilters {
  q?: string | undefined;
  fuel?: FuelType | undefined;
  transmission?: Transmission | undefined;
  max_price?: number | undefined;
  max_mil?: number | undefined;
  page?: number | undefined;
}

/* ---------- Swedish labels ---------- */

export const FUEL_LABELS: Record<FuelType, string> = {
  petrol: "Bensin",
  diesel: "Diesel",
  hybrid: "Hybrid",
  plug_in_hybrid: "Laddhybrid",
  electric: "El",
};

export const TRANSMISSION_LABELS: Record<Transmission, string> = {
  automatic: "Automat",
  manual: "Manuell",
};

export const BODY_LABELS: Record<string, string> = {
  estate: "Kombi",
  hatchback: "Halvkombi",
  suv: "SUV",
  sedan: "Sedan",
  coupe: "Coupé",
  convertible: "Cabriolet",
  van: "Transportbil",
  mpv: "Familjebil",
};

export const FUEL_VALUES = Object.keys(FUEL_LABELS) as FuelType[];
export const TRANSMISSION_VALUES = Object.keys(TRANSMISSION_LABELS) as Transmission[];

export function fuelLabel(value: string): string {
  return FUEL_LABELS[value as FuelType] ?? value;
}
export function transmissionLabel(value: string): string {
  return TRANSMISSION_LABELS[value as Transmission] ?? value;
}
/** Documented backend values: "four_wheel_drive" | "two_wheel_drive". */
export const DRIVETRAIN_LABELS: Record<string, string> = {
  four_wheel_drive: "Fyrhjulsdrift",
  two_wheel_drive: "Tvåhjulsdrift",
};
/** Requirement value → Swedish; undocumented values are shown unchanged. */
export function drivetrainLabel(value: string): string {
  return DRIVETRAIN_LABELS[value] ?? value;
}
/** A listing's drivetrain: anything but a documented value (absent, null, unknown) is "Uppgift saknas". */
export function listingDrivetrainLabel(value: string | null | undefined): string {
  return (value && DRIVETRAIN_LABELS[value]) || "Uppgift saknas";
}
export function bodyLabel(value: string | null): string | null {
  if (!value) return null;
  return BODY_LABELS[value] ?? value;
}

/* ---------- Formatting ---------- */

const sekFormatter = new Intl.NumberFormat("sv-SE", {
  style: "currency",
  currency: "SEK",
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});
const numberFormatter = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 0 });

/** Normalise the narrow no-break spaces Intl uses so output is predictable. */
const normaliseSpaces = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

/** 129900 → "129 900 kr" */
export function formatPriceSek(value: number): string {
  return normaliseSpaces(sekFormatter.format(value));
}

/** Swedish mil = km / 10. 35000 km → 3500 */
export function kmToMil(km: number): number {
  return Math.round(km / 10);
}

/** 35000 km → "3 500 mil" */
export function formatMileageMil(km: number): string {
  return `${normaliseSpaces(numberFormatter.format(kmToMil(km)))} mil`;
}

export function formatNumber(value: number): string {
  return normaliseSpaces(numberFormatter.format(value));
}

/* ---------- Request building ---------- */

export function buildListingsUrl(filters: ListingFilters, baseUrl = BILVAL_API_BASE_URL): string {
  const url = new URL(apiUrl(LISTINGS_PATH, baseUrl));
  const q = filters.q?.trim();
  if (q) url.searchParams.set("q", q);
  if (filters.fuel) url.searchParams.set("fuel", filters.fuel);
  if (filters.transmission) url.searchParams.set("transmission", filters.transmission);
  if (filters.max_price && filters.max_price > 0)
    url.searchParams.set("max_price", String(Math.floor(filters.max_price)));
  if (filters.max_mil && filters.max_mil > 0)
    url.searchParams.set("max_mil", String(Math.floor(filters.max_mil)));
  if (filters.page && filters.page > 1) url.searchParams.set("page", String(Math.floor(filters.page)));
  return url.toString();
}

/* ---------- Fetching ---------- */

export type ListingsErrorKind =
  | "connection"
  | "timeout"
  | "invalid_filters"
  | "rate_limited"
  | "unavailable"
  | "server";

export class ListingsError extends Error {
  kind: ListingsErrorKind;
  status?: number | undefined;
  retryAfterSeconds?: number | undefined;
  constructor(kind: ListingsErrorKind, message: string, status?: number, retryAfterSeconds?: number) {
    super(message);
    this.name = "ListingsError";
    this.kind = kind;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function isListingsResponse(data: unknown): data is ListingsResponse {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return (
    Array.isArray(d["items"]) &&
    typeof d["page"] === "number" &&
    typeof d["total"] === "number" &&
    typeof d["totalPages"] === "number"
  );
}

/**
 * Fetch one page of listings from the live API. Never falls back to local or
 * mock data — failures are thrown as ListingsError so the UI can show them.
 */
export async function fetchListings(
  filters: ListingFilters,
  options: { signal?: AbortSignal; baseUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<ListingsResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = buildListingsUrl(filters, options.baseUrl);

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? LISTINGS_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort);

  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      signal: controller.signal,
      credentials: "omit",
    });
  } catch (err) {
    // A caller-initiated cancel (e.g. filters changed) is not a failure.
    if (options.signal?.aborted && !timedOut) throw err;
    if (timedOut) {
      throw new ListingsError("timeout", "Bildatabasen svarade inte i tid.");
    }
    throw new ListingsError("connection", "Kunde inte nå bildatabasen.");
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", onAbort);
  }

  const body = await readJson(res);

  if (!res.ok) {
    const apiMessage = safeApiMessage(body);
    const retryAfter = parseRetryAfter(res.headers.get("Retry-After"));
    if (res.status === 400) {
      throw new ListingsError("invalid_filters", apiMessage ?? "Ogiltiga sökfilter.", 400);
    }
    if (res.status === 429) {
      throw new ListingsError(
        "rate_limited",
        apiMessage ?? "För många sökningar just nu.",
        429,
        retryAfter,
      );
    }
    if (res.status === 502 || res.status === 503) {
      throw new ListingsError(
        "unavailable",
        apiMessage ?? "Bildatabasen är tillfälligt otillgänglig.",
        res.status,
        retryAfter,
      );
    }
    throw new ListingsError(
      "server",
      apiMessage ?? `Bildatabasen svarade med ett fel (${res.status}).`,
      res.status,
    );
  }

  if (!isListingsResponse(body)) {
    throw new ListingsError("server", "Bildatabasen skickade ett oväntat svar.", res.status);
  }
  return body;
}
