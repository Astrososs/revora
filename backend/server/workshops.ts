import directory from "../data/workshops/mekonomen-stockholm.json";
import geo from "../data/geo/stockholm-postcodes.json";

/**
 * Nearby Mekonomen workshops from a small verified directory. Proximity is computed
 * here, never by a language model: postcode or area → approximate coordinate →
 * straight-line distance. The postcode is used only for this lookup; it is never
 * stored in the profile, the conversation token or logs.
 */
export interface Workshop {
  id: string; name: string; street: string; postcode: string; city: string; lat: number; lon: number;
  telephone: string; booking_url: string; source_url: string; verified_on: string; pre_purchase_inspection_verified: boolean;
}
export type Origin = {kind: "postcode" | "prefix" | "area"; label: string; lat: number; lon: number};
export type Lookup = {status: "found"; origin: Origin} | {status: "unresolved"; reason: "invalid_postcode" | "outside_area" | "unknown_area"};

const WORKSHOPS = directory.workshops as Workshop[];
const POSTCODES = geo.postcodes as unknown as Record<string, [number, number]>;
const PREFIXES = geo.prefixes as unknown as Record<string, [number, number]>;
const AREAS = geo.areas as unknown as Record<string, [number, number, string]>;
export const FINDER_URL = "";
export const GEO_ATTRIBUTION = `Postnummerområden: ${geo.source.attribution} (${geo.source.license.split(" (")[0]})`;
export const INSPECTION_NOTE = "Kontakta verkstaden och fråga om kontroll inför köp.";

/** Swedish postcode, with or without a space ("114 35", "11435", "SE-114 35"). */
export function parsePostcode(text: string): string | null {
  const m = /^\s*(?:se-?\s*)?(\d{3})\s?(\d{2})\s*$/i.exec(text) ?? /(?:postnummer|postnr)\D{0,12}(\d{3})\s?(\d{2})(?!\d)/i.exec(text);
  if (!m) return null;
  const code = m[1] + m[2];
  return Number(code) >= 10000 && Number(code) <= 98999 ? code : null;
}
export const looksLikePostcode = (text: string) => /^\s*(?:se-?\s*)?\d[\d\s]{3,6}\s*$/i.test(text);
const pretty = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;

export function lookup(text: string): Lookup {
  const code = parsePostcode(text);
  if (code) {
    if (POSTCODES[code]) return {status: "found", origin: {kind: "postcode", label: `postnummer ${pretty(code)}`, lat: POSTCODES[code][0], lon: POSTCODES[code][1]}};
    const prefix = PREFIXES[code.slice(0, 3)];
    if (prefix) return {status: "found", origin: {kind: "prefix", label: `postnummerområdet ${code.slice(0, 3)} xx`, lat: prefix[0], lon: prefix[1]}};
    return {status: "unresolved", reason: "outside_area"};
  }
  if (looksLikePostcode(text)) return {status: "unresolved", reason: "invalid_postcode"};
  const key = text.trim().replace(/[.!?]+$/, "").replace(/^(?:i|på|nära|runt|vid|kring|i närheten av)\s+/iu, "").trim().toLocaleLowerCase("sv-SE");
  const area = AREAS[key];
  return area ? {status: "found", origin: {kind: "area", label: area[2], lat: area[0], lon: area[1]}} : {status: "unresolved", reason: "unknown_area"};
}

export function distanceKm(a: {lat: number; lon: number}, b: {lat: number; lon: number}): number {
  const rad = (d: number) => d * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export interface WorkshopResult {
  name: string; address: string; telephone: string; bookingUrl: string; sourceUrl: string; verifiedOn: string;
  distanceKm: number; distanceText: string; inspectionNote: string;
  /** The workshop's own verified coordinates, for the map. */
  lat: number; lon: number;
}

export function nearest(origin: Origin, limit = 3, workshops: Workshop[] = WORKSHOPS): WorkshopResult[] {
  return workshops.map(w => ({w, d: distanceKm(origin, w)}))
    .sort((a, b) => a.d - b.d || a.w.name.localeCompare(b.w.name, "sv"))
    .slice(0, limit)
    .map(({w, d}) => {
      const rounded = d < 10 ? Math.round(d * 10) / 10 : Math.round(d);
      return {name: w.name, address: `${w.street}, ${w.postcode} ${w.city}`, telephone: w.telephone, bookingUrl: w.booking_url,
        sourceUrl: w.source_url, verifiedOn: w.verified_on, distanceKm: rounded, lat: w.lat, lon: w.lon,
        distanceText: `ca ${String(rounded).replace(".", ",")} km fågelvägen`,
        inspectionNote: w.pre_purchase_inspection_verified ? "Verkstaden anger kontroll inför köp." : INSPECTION_NOTE};
    });
}

export const directorySize = () => WORKSHOPS.length;
