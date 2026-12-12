import { readFile } from "node:fs/promises";
import { ApiError, failure, headers, json, originAllowed } from "./http";
import { loadSnapshot, photoFile, publicCar } from "./inventory";
import { budgetPrice, displayPrice } from "./match";
import { baseUrl } from "./search";

export const PAGE_SIZE = 12;
const FUELS = ["petrol", "diesel", "hybrid", "plug_in_hybrid", "electric"];
const GEARS = ["automatic", "manual"];

function positive(params: URLSearchParams, key: string): number | undefined {
  const raw = params.get(key);
  if (raw === null || raw === "") return undefined;
  if (!/^\d{1,9}$/.test(raw) || Number(raw) < 1) throw new ApiError("INVALID_FILTERS", "Ogiltiga sökfilter.", 400);
  return Number(raw);
}

/** The listings matching the request's filters, in display order. Shared by the list and the map. */
function filtered(params: URLSearchParams) {
  if (["dataset", "dataset_id", "schema", "source_site"].some(k => params.has(k))) throw new ApiError("INVALID_FILTERS", "Inventariet kan inte väljas av klienten.", 400);
  const q = (params.get("q") ?? "").trim().toLocaleLowerCase("sv-SE").slice(0, 150);
  const fuel = params.get("fuel") || undefined, gear = params.get("transmission") || undefined;
  if (fuel && !FUELS.includes(fuel) || gear && !GEARS.includes(gear)) throw new ApiError("INVALID_FILTERS", "Ogiltiga sökfilter.", 400);
  const maxPrice = positive(params, "max_price"), maxMil = positive(params, "max_mil");
  const snapshot = loadSnapshot();
  // A filter never matches an unknown value: a car with no price is not "under" a price limit.
  const items = snapshot.listings.filter(c => (!q || `${c.title} ${c.make} ${c.model} ${c.location ?? ""}`.toLocaleLowerCase("sv-SE").includes(q))
    && (!fuel || c.fuel_type === fuel) && (!gear || c.transmission === gear)
    && (maxPrice === undefined || (budgetPrice(c) ?? Infinity) <= maxPrice)
    && (maxMil === undefined || c.mileage_km !== null && c.mileage_km <= maxMil * 10))
    .sort((a, b) => displayPrice(a) - displayPrice(b) || a.id.localeCompare(b.id));
  return {snapshot, items};
}

/** GET /api/listings over the fixed local snapshot; same filters and page shape as before. */
export function handleListings(request: Request): Response {
  if (!originAllowed(request)) return json(request, {code: "ORIGIN_DENIED", error: "Ursprunget är inte tillåtet."}, 403, "GET");
  try {
    const params = new URL(request.url).searchParams;
    const page = positive(params, "page") ?? 1;
    const {snapshot, items} = filtered(params);
    const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    const base = baseUrl(request);
    return json(request, {items: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(c => publicCar(c, base)),
      total: items.length, page, totalPages, notice: snapshot.notice}, 200, "GET");
  } catch (error) {
    if (error instanceof ApiError) return failure(request, error, "GET");
    return json(request, {code: "LISTINGS_UNAVAILABLE", error: "Bilregistret är tillfälligt otillgängligt."}, 503, "GET");
  }
}

/**
 * GET /api/listings/map: every car matching the same filters as /api/listings (no paging), so the
 * map always shows the current filter result. Only cars with a resolved dealer location are
 * placed; the rest are counted, never positioned by guesswork.
 */
export function handleListingsMap(request: Request): Response {
  if (!originAllowed(request)) return json(request, {code: "ORIGIN_DENIED", error: "Ursprunget är inte tillåtet."}, 403, "GET");
  try {
    const params = new URL(request.url).searchParams;
    if (params.has("page")) throw new ApiError("INVALID_FILTERS", "Kartan visar alla träffar och har inga sidor.", 400);
    const {snapshot, items} = filtered(params);
    const base = baseUrl(request);
    const located = items.filter(c => c.dealer_location).map(c => publicCar(c, base));
    return json(request, {items: located, total: items.length, located: located.length, missing: items.length - located.length, notice: snapshot.notice}, 200, "GET");
  } catch (error) {
    if (error instanceof ApiError) return failure(request, error, "GET");
    return json(request, {code: "LISTINGS_UNAVAILABLE", error: "Bilregistret är tillfälligt otillgängligt."}, 503, "GET");
  }
}

/** GET /api/photos/{listing}/{file}: only files recorded for that listing in the snapshot. */
export async function handlePhoto(request: Request, listing: string, file: string): Promise<Response> {
  // The key and file only select a photo recorded in the snapshot; they never form a path themselves.
  const found = /^[a-z0-9-]{6,48}$/.test(listing) && /^\d{2}\.(?:jpg|png|webp)$/.test(file) ? photoFile(listing, file) : null;
  if (!found) return new Response("Not found", {status: 404, headers: headers(request, "GET")});
  try {
    const bytes = await readFile(found.absolute);
    const h = headers(request, "GET");
    h.set("Content-Type", found.contentType);
    h.set("Cache-Control", "private, max-age=86400");
    return new Response(new Uint8Array(bytes), {status: 200, headers: h});
  } catch {
    return new Response("Not found", {status: 404, headers: headers(request, "GET")});
  }
}
