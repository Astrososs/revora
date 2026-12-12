const FALLBACK_API_BASE_URL = "http://127.0.0.1:3201";

export function normaliseBaseUrl(raw: string): string {
  return raw
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/api$/i, "")
    .replace(/\/+$/, "");
}

export const BILVAL_API_BASE_URL: string = normaliseBaseUrl(
  (import.meta.env["VITE_BILVAL_API_BASE_URL"] as string | undefined)?.trim() || FALLBACK_API_BASE_URL,
);

export const LISTINGS_PATH = "/api/listings";
export const AI_SEARCH_PATH = "/api/ai-search";

/** Join the configured base URL with an API path, without duplicate segments. */
export function apiUrl(path: string, baseUrl: string = BILVAL_API_BASE_URL): string {
  return `${normaliseBaseUrl(baseUrl)}${path}`;
}

/** The API returns a fixed page size of 12 listings. */
export const PAGE_SIZE = 12;

/** Client timeouts. */
export const LISTINGS_TIMEOUT_MS = 20_000;
export const AI_SEARCH_TIMEOUT_MS = 60_000;
