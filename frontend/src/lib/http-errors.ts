/** Shared helpers for reading backend error responses safely. */

/** Longest wait honoured (24 h). */
export const MAX_RETRY_AFTER_S = 86_400;

/**
 * A wait in whole seconds as Swedish minutes/hours, e.g. 3600 → "cirka 60 minuter",
 * 7200 → "cirka 2 timmar". Rounded up so the visitor never tries too early.
 */
export function formatWait(seconds: number): string {
  if (seconds < 60) return "mindre än en minut";
  if (seconds <= 3600) {
    const m = Math.ceil(seconds / 60);
    return m === 1 ? "cirka 1 minut" : `cirka ${m} minuter`;
  }
  const h = Math.ceil(seconds / 3600);
  return `cirka ${h} timmar`;
}

/**
 * Clock time a wait ends, in Stockholm time, e.g. "01:00". Rounded up to the
 * next whole minute; only the few seconds of network delay after a minute
 * (up to 5 s) are absorbed, so 01:00:02 still reads "01:00". Sending stays
 * blocked until the exact deadline either way.
 */
export function formatRetryClock(deadlineMs: number, timeZone = "Europe/Stockholm"): string {
  const rounded = Math.ceil((deadlineMs - 5_000) / 60_000) * 60_000;
  return new Intl.DateTimeFormat("sv-SE", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(rounded));
}

/** Remaining wait for the countdown, e.g. "2 tim 49 min kvar", "5 min kvar". Minutes round up. */
export function formatRemaining(seconds: number): string {
  if (seconds <= 0) return "";
  if (seconds < 60) return "mindre än en minut kvar";
  const totalMin = Math.ceil(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} min kvar`;
  return m === 0 ? `${h} tim kvar` : `${h} tim ${m} min kvar`;
}

/** Parse a Retry-After header (seconds or HTTP date) into whole seconds. */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Math.min(Number(trimmed), MAX_RETRY_AFTER_S);
  const date = Date.parse(trimmed);
  if (Number.isFinite(date)) return Math.max(0, Math.min(Math.ceil((date - now) / 1000), MAX_RETRY_AFTER_S));
  return undefined;
}

/**
 * Pull a displayable message out of an error body. Only plain strings are
 * accepted, trimmed and length-limited; React renders them as text, never HTML.
 */
export function safeApiMessage(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const raw = (body as { error?: unknown }).error;
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > 300 ? `${text.slice(0, 297)}…` : text;
}

export function safeApiCode(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const raw = (body as { code?: unknown }).code;
  return typeof raw === "string" && /^[A-Z_]{1,40}$/.test(raw) ? raw : null;
}

export async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}
