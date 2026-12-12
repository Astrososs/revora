import { AI_SEARCH_PATH, AI_SEARCH_TIMEOUT_MS, apiUrl, BILVAL_API_BASE_URL } from "./bilval-config";
import { parseRetryAfter, readJson, safeApiCode, safeApiMessage } from "./http-errors";
import { comparablePriceSek, type Listing } from "./listings";

/* ---------- Types (mirrors the backend contract) ---------- */

export type KnownAiStatus = "clarification" | "matches" | "no_matches" | "needs_verification";
/**
 * The backend owns the conversation states. Statuses the client doesn't know
 * (e.g. a new approval step) are shown as a normal reply — message, questions,
 * options and limitations — but never as car cards.
 */
export type AiStatus = KnownAiStatus | (string & {});
export const AI_STATUSES: KnownAiStatus[] = [
  "clarification",
  "matches",
  "no_matches",
  "needs_verification",
];

export interface AiRequirement {
  field: string;
  values: string[];
  priority: "essential" | "preference" | string;
}

export interface AiMatch {
  listing: Listing;
  explanation: string;
  compromises: string[];
  unverifiedRequirements: string[];
  /** Personal points from the backend, each tied to the customer's profile and this listing. */
  insights?: AiInsights | undefined;
}

/** Backend-generated, deterministic; the UI only shows them, never adds its own claims. */
export interface AiInsights {
  /** "Fördelar för dig", at most 3. */
  pros: string[];
  /** "Att tänka på", at most 2; real trade-offs only. */
  considerations: string[];
  /** "Behöver kontrolleras": missing information, kept apart from trade-offs. */
  checks: string[];
}

export function parseInsights(raw: unknown): AiInsights | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const list = (v: unknown, max: number) => texts(v).filter((t) => t.length <= 300).slice(0, max);
  const insights = { pros: list(r["pros"], 3), considerations: list(r["considerations"], 2), checks: list(r["checks"], 6) };
  return insights.pros.length || insights.considerations.length || insights.checks.length ? insights : undefined;
}

/**
 * Optional structured answer suggestions for a follow-up question.
 * NOT part of the current backend contract — proposed extension. The UI only
 * renders suggestions when the backend sends this; it never derives options
 * from the question text.
 */
export interface AiQuestionOption {
  label: string;
  /** Text to prepare as the answer; defaults to `label`. */
  answer?: string | undefined;
}

export interface AiQuestionGroup {
  label?: string | undefined;
  options: AiQuestionOption[];
  /** Allow typing a city (e.g. alongside a "Hela Sverige" option). */
  cityInput?: { label: string; placeholder?: string | undefined } | undefined;
  /**
   * The backend marks a group where several options may be picked together
   * (`multiple: true` or `selection: "multiple"`). Otherwise one option per group.
   */
  multiple?: boolean | undefined;
}

export interface AiQuestionDetail {
  /** Must equal the matching entry in `questions`. */
  text: string;
  groups: AiQuestionGroup[];
}

/**
 * A confirmed situation fact (not a search requirement), e.g.
 * { field: "daily_distance_km", value: "50" } or { field: "home_charging", value: "home" }.
 * Unknown facts have no entry; look them up by field, never by position.
 */
export interface AiFact {
  field: string;
  value: string;
}

export interface AiSearchResponse {
  status: AiStatus;
  message: string;
  questions: string[];
  /** `facts` is optional: older saved transcripts in this tab may lack it. */
  profile: { requirements: AiRequirement[]; answered: string[]; facts?: AiFact[] | undefined };
  matches: AiMatch[];
  candidates: AiMatch[];
  limitations: string[];
  inventory: { source: string; totalScanned: number; complete: boolean } | null;
  conversationToken: string;
  expiresAt: string;
  demoNotice?: string | undefined;
  /** Aligned with `questions`; null where the backend sent no structure. */
  questionDetails: (AiQuestionDetail | null)[];
  /**
   * How the cards are ordered, e.g. { basis: "price_ascending", text: "Sorterat efter pris, lägst först." }.
   * Optional; `text` is shown as sent. It never means "best family fit".
   */
  sorting?: { basis: string; text: string } | undefined;
  /**
   * Optional suggested next step after the shortlist, e.g. "Vill du begränsa
   * sökningen till automat?". Shown as sent; never submitted automatically.
   */
  nextStep?: string | undefined;
  /**
   * Optional summary the backend shows before asking for approval (string or
   * list of lines). Shown as sent; approval itself is a normal question option.
   */
  summary?: string[] | undefined;
  /** Optional offer after a shortlist ("Nästa steg inför köpet"); never required. */
  followUp?: AiFollowUp | undefined;
  checklist?: AiChecklist | undefined;
  workshops?: AiWorkshops | undefined;
}

/** Only these two properties are ever sent. */
export interface AiSearchRequest {
  message: string;
  conversationToken?: string;
}

export const MAX_MESSAGE_LENGTH = 2000;

/**
 * Build the request body. `conversationToken` is included only when it is a
 * nonempty string from the last successful response — never null, history or
 * profile data.
 */
export function buildAiSearchBody(
  message: string,
  conversationToken?: string | null,
): AiSearchRequest {
  const body: AiSearchRequest = { message: message.trim() };
  if (typeof conversationToken === "string" && conversationToken.length > 0) {
    body.conversationToken = conversationToken;
  }
  return body;
}

/* ---------- Errors ---------- */

export type AiSearchErrorKind =
  | "connection"
  | "timeout"
  | "invalid_request"
  | "invalid_conversation"
  | "origin_denied"
  | "turn_limit"
  | "rate_limited"
  | "busy"
  | "ai_unavailable"
  | "unavailable"
  | "server";

/**
 * What the browser saw for a failed request. Never includes the visitor's
 * message or the conversation token.
 */
export interface AiRequestDiagnostics {
  url: string;
  method: "POST";
  /** Milliseconds from sending until the failure was known. */
  durationMs: number;
  /** HTTP status, or undefined when no response arrived at all. */
  status?: number | undefined;
  /** "Name: message" of the error the browser threw, if any. */
  browserError?: string | undefined;
  /** Who stopped the request early: our own time limit, or nobody. */
  cancelledBy: "timeout" | null;
  /** navigator.onLine at the moment of failure (undefined outside a browser). */
  browserOnline?: boolean | undefined;
}

export class AiSearchError extends Error {
  kind: AiSearchErrorKind;
  status?: number | undefined;
  code?: string | undefined;
  retryAfterSeconds?: number | undefined;
  diagnostics?: AiRequestDiagnostics | undefined;
  constructor(
    kind: AiSearchErrorKind,
    message: string,
    extra: { status?: number | undefined; code?: string | null; retryAfterSeconds?: number | undefined } = {},
  ) {
    super(message);
    this.name = "AiSearchError";
    this.kind = kind;
    this.status = extra.status;
    this.code = extra.code ?? undefined;
    this.retryAfterSeconds = extra.retryAfterSeconds;
  }

  /** The conversation cannot continue; the visitor must start over. */
  get needsRestart(): boolean {
    return this.kind === "invalid_conversation" || this.kind === "turn_limit";
  }
}

/**
 * When the backend sent Retry-After, the moment (ms epoch) before which no new
 * request may be sent. Null when there is nothing to wait for.
 */
export function retryNotBefore(error: AiSearchError, now: number): number | null {
  const s = error.retryAfterSeconds;
  return typeof s === "number" && s > 0 ? now + s * 1000 : null;
}

/**
 * Minimum pause after any failed send. A failure can come back in a few
 * milliseconds, so without it a double-click on "Skicka igen" would POST the
 * same turn twice. The backend does not deduplicate turns.
 */
export const MIN_RETRY_GAP_MS = 2_000;

/** Earliest moment the visitor may send again: Retry-After or the minimum gap, whichever is later. */
export function nextSendAllowedAt(error: AiSearchError, now: number): number {
  return Math.max(retryNotBefore(error, now) ?? 0, now + MIN_RETRY_GAP_MS);
}

const describeBrowserError = (err: unknown): string =>
  err instanceof Error ? `${err.name}: ${err.message}` : String(err);

const isOnline = (): boolean | undefined =>
  typeof navigator !== "undefined" && typeof navigator.onLine === "boolean"
    ? navigator.onLine
    : undefined;

function errorFromResponse(
  status: number,
  body: unknown,
  retryAfter: number | undefined,
): AiSearchError {
  const code = safeApiCode(body);
  const msg = safeApiMessage(body);
  const extra = { status, code, retryAfterSeconds: retryAfter };
  switch (status) {
    case 400:
      return code === "INVALID_CONVERSATION"
        ? new AiSearchError(
            "invalid_conversation",
            msg ?? "Samtalet har gått ut eller kan inte fortsätta. Börja en ny sökning.",
            extra,
          )
        : new AiSearchError("invalid_request", msg ?? "Meddelandet kunde inte tas emot.", extra);
    case 403:
      return new AiSearchError(
        "origin_denied",
        msg ?? "Den här webbplatsen har inte behörighet att använda AI-sökningen.",
        extra,
      );
    case 409:
      return new AiSearchError(
        "turn_limit",
        msg ?? "Samtalet har nått sitt maxantal frågor. Börja en ny sökning.",
        extra,
      );
    case 429:
      return new AiSearchError(
        "rate_limited",
        msg ?? "AI-sökningen har en tillfällig gräns för antal förfrågningar.",
        extra,
      );
    case 502:
      return new AiSearchError(
        "ai_unavailable",
        msg ?? "AI-tjänsten kunde inte tolka meddelandet just nu. Försök igen.",
        extra,
      );
    case 503:
      // BUSY is a short, temporary overload (not the 429 request limit).
      return code === "BUSY"
        ? new AiSearchError("busy", msg ?? "AI-sökningen har många förfrågningar just nu.", extra)
        : new AiSearchError(
            "unavailable",
            msg ?? "AI-sökningen är tillfälligt otillgänglig.",
            extra,
          );
    // A gateway in front of the service gave up waiting for it.
    case 504:
    case 524:
      return new AiSearchError(
        "timeout",
        msg ??
          "AI-sökningen svarade inte i tid. Tjänsten är nåbar men kan vara överbelastad – försök igen om en stund.",
        extra,
      );
    // The gateway is up but cannot reach the service behind it (e.g. the tunnel is down).
    case 521:
    case 522:
    case 523:
    case 530:
      return new AiSearchError(
        "unavailable",
        msg ?? "AI-sökningen går inte att nå just nu. Tjänsten kan vara avstängd eller ha bytt adress.",
        extra,
      );
    default:
      return new AiSearchError(
        "server",
        msg ?? `AI-sökningen svarade med ett fel (${status}).`,
        extra,
      );
  }
}

/* ---------- Response validation ---------- */

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** Display lists (limitations, compromises): blank entries are dropped so no empty bullets render. */
const texts = (v: unknown): string[] => strings(v).map((x) => x.trim()).filter(Boolean);

function parseMatches(v: unknown): AiMatch[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((m): m is Record<string, unknown> => !!m && typeof m === "object")
    .filter((m) => !!m["listing"] && typeof m["listing"] === "object")
    .map((m) => ({
      listing: m["listing"] as Listing,
      explanation: typeof m["explanation"] === "string" ? m["explanation"].trim() : "",
      compromises: texts(m["compromises"]),
      unverifiedRequirements: texts(m["unverifiedRequirements"]),
      insights: parseInsights(m["insights"]),
    }));
}

const shortText = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t && t.length <= max ? t : null;
};

function parseGroup(raw: unknown): AiQuestionGroup | null {
  if (!raw || typeof raw !== "object") return null;
  const g = raw as Record<string, unknown>;
  const options: AiQuestionOption[] = Array.isArray(g["options"])
    ? (g["options"] as unknown[])
        .map((o) => {
          if (!o || typeof o !== "object") return null;
          const label = shortText((o as Record<string, unknown>)["label"], 40);
          if (!label) return null;
          const answer = shortText((o as Record<string, unknown>)["answer"], 200) ?? undefined;
          return { label, answer };
        })
        .filter((o): o is NonNullable<typeof o> => o !== null)
        .slice(0, 6)
    : [];
  let cityInput: AiQuestionGroup["cityInput"];
  const ci = g["cityInput"];
  if (ci && typeof ci === "object") {
    const label = shortText((ci as Record<string, unknown>)["label"], 40) ?? "Ort";
    const placeholder = shortText((ci as Record<string, unknown>)["placeholder"], 60) ?? undefined;
    cityInput = { label, placeholder };
  }
  if (!options.length && !cityInput) return null;
  const multiple = g["multiple"] === true || g["selection"] === "multiple";
  return {
    label: shortText(g["label"], 60) ?? undefined,
    options,
    cityInput,
    ...(multiple ? { multiple: true } : {}),
  };
}

/** Optional approval summary: a string or a list of strings; blanks dropped. */
export function parseSummary(raw: unknown): string[] | undefined {
  const list = typeof raw === "string" ? [raw] : Array.isArray(raw) ? raw : [];
  const lines = list
    .filter((s): s is string => typeof s === "string")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20);
  return lines.length ? lines : undefined;
}

/** Match structured details to the plain questions by exact text; ignore anything else. */
export function parseQuestionDetails(
  raw: unknown,
  questions: string[],
): (AiQuestionDetail | null)[] {
  const list = Array.isArray(raw) ? raw : [];
  return questions.map((q) => {
    const found = list.find(
      (d) => !!d && typeof d === "object" && (d as Record<string, unknown>)["text"] === q,
    ) as Record<string, unknown> | undefined;
    if (!found || !Array.isArray(found["groups"])) return null;
    const groups = (found["groups"] as unknown[])
      .map(parseGroup)
      .filter((g): g is AiQuestionGroup => g !== null)
      .slice(0, 3);
    return groups.length ? { text: q, groups } : null;
  });
}

/** `profile.facts` is optional; anything that isn't { field: string, value: string } is ignored. */
export function parseFacts(raw: unknown): AiFact[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((f): f is Record<string, unknown> => !!f && typeof f === "object")
    .filter((f) => typeof f["field"] === "string" && typeof f["value"] === "string")
    .map((f) => ({ field: f["field"] as string, value: (f["value"] as string).trim() }))
    .filter((f) => f.value.length > 0);
}

export function parseAiSearchResponse(data: unknown): AiSearchResponse | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  // Any nonempty status is accepted; unknown ones never unlock car cards (see visibleResults).
  if (typeof d["status"] !== "string" || !/^[a-z][a-z0-9_]{0,40}$/.test(d["status"])) return null;
  if (typeof d["conversationToken"] !== "string" || !d["conversationToken"]) return null;

  const profileRaw = (
    d["profile"] && typeof d["profile"] === "object" ? d["profile"] : {}
  ) as Record<string, unknown>;
  const requirements = Array.isArray(profileRaw["requirements"])
    ? (profileRaw["requirements"] as unknown[])
        .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
        .filter((r) => typeof r["field"] === "string")
        .map((r) => ({
          field: r["field"] as string,
          values: strings(r["values"]),
          priority: typeof r["priority"] === "string" ? (r["priority"] as string) : "preference",
        }))
    : [];

  const inv = d["inventory"];
  const inventory =
    inv &&
    typeof inv === "object" &&
    typeof (inv as Record<string, unknown>)["totalScanned"] === "number"
      ? (inv as AiSearchResponse["inventory"])
      : null;

  // Show exactly what the backend sends — never drop questions client-side.
  const questions = strings(d["questions"]);

  return {
    status: d["status"] as AiStatus,
    message: typeof d["message"] === "string" ? d["message"] : "",
    questions,
    questionDetails: parseQuestionDetails(d["questionDetails"], questions),
    profile: {
      requirements,
      answered: strings(profileRaw["answered"]),
      facts: parseFacts(profileRaw["facts"]),
    },
    matches: parseMatches(d["matches"]),
    candidates: parseMatches(d["candidates"]),
    limitations: texts(d["limitations"]),
    inventory,
    conversationToken: d["conversationToken"] as string,
    expiresAt: typeof d["expiresAt"] === "string" ? d["expiresAt"] : "",
    demoNotice: typeof d["demoNotice"] === "string" ? d["demoNotice"] : undefined,
    sorting: parseSorting(d["sorting"]),
    nextStep: shortText(d["nextStep"], 300) ?? undefined,
    summary: parseSummary(d["summary"]),
    followUp: parseFollowUp(d["followUp"]),
    checklist: parseChecklist(d["checklist"]),
    workshops: parseWorkshops(d["workshops"]),
  };
}

/* ---------- Optional "Nästa steg inför köpet" ---------- */

/** Offered after a shortlist; never required. Buttons send `answer` as an ordinary message. */
export interface AiFollowUp {
  text: string;
  options: { label: string; answer: string }[];
}

/** Viewing checklist for one recommended car. General advice and model-specific info are separate sections. */
export interface AiChecklist {
  car: { id: string; make: string; model: string; year: number | null };
  sections: { title: string; items: string[] }[];
  note: string;
}

export interface AiWorkshop {
  name: string;
  address: string;
  telephone: string;
  bookingUrl: string;
  sourceUrl: string;
  verifiedOn: string;
  distanceText: string;
  inspectionNote: string;
  /** The workshop's verified coordinates, when the backend sends them (for the map). */
  lat?: number | undefined;
  lon?: number | undefined;
}

export interface AiWorkshops {
  origin: { label: string; kind: string } | null;
  results: AiWorkshop[];
  distanceNote: string;
  directoryNote: string;
  bookingNote: string;
  finderUrl: string;
  attribution: string;
}

/** Only official Mekonomen pages may become buttons. */
const WORKSHOP_HOSTS = new Set(["www.mekonomen.se", "boka.mekonomen.se"]);
export function safeWorkshopUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && WORKSHOP_HOSTS.has(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

export function parseFollowUp(raw: unknown): AiFollowUp | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const f = raw as Record<string, unknown>;
  const text = shortText(f["text"], 200);
  const options = (Array.isArray(f["options"]) ? f["options"] : [])
    .map((o) => {
      if (!o || typeof o !== "object") return null;
      const label = shortText((o as Record<string, unknown>)["label"], 40);
      const answer = shortText((o as Record<string, unknown>)["answer"], 200) ?? label;
      return label && answer ? { label, answer } : null;
    })
    .filter((o): o is { label: string; answer: string } => o !== null)
    .slice(0, 4);
  return text && options.length ? { text, options } : undefined;
}

export function parseChecklist(raw: unknown): AiChecklist | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const c = raw as Record<string, unknown>;
  const car = c["car"] as Record<string, unknown> | undefined;
  if (!car || typeof car["make"] !== "string" || typeof car["model"] !== "string") return undefined;
  const sections = (Array.isArray(c["sections"]) ? c["sections"] : [])
    .map((s) => {
      if (!s || typeof s !== "object") return null;
      const title = shortText((s as Record<string, unknown>)["title"], 80);
      const items = texts((s as Record<string, unknown>)["items"]).slice(0, 12);
      return title && items.length ? { title, items } : null;
    })
    .filter((s): s is { title: string; items: string[] } => s !== null)
    .slice(0, 6);
  const note = shortText(c["note"], 300);
  if (!sections.length || !note) return undefined;
  return {
    car: {
      id: typeof car["id"] === "string" ? car["id"] : "",
      make: car["make"],
      model: car["model"],
      year: typeof car["year"] === "number" ? car["year"] : null,
    },
    sections,
    note,
  };
}

export function parseWorkshops(raw: unknown): AiWorkshops | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const w = raw as Record<string, unknown>;
  const finderUrl = safeWorkshopUrl(w["finderUrl"]);
  if (!finderUrl) return undefined;
  const results = (Array.isArray(w["results"]) ? w["results"] : [])
    .map((r): AiWorkshop | null => {
      if (!r || typeof r !== "object") return null;
      const x = r as Record<string, unknown>;
      const name = shortText(x["name"], 120);
      const address = shortText(x["address"], 160);
      const bookingUrl = safeWorkshopUrl(x["bookingUrl"]);
      const sourceUrl = safeWorkshopUrl(x["sourceUrl"]);
      const distanceText = shortText(x["distanceText"], 60);
      const inspectionNote = shortText(x["inspectionNote"], 200);
      if (!name || !address || !bookingUrl || !sourceUrl || !distanceText || !inspectionNote) return null;
      const lat = x["lat"], lon = x["lon"];
      const located = typeof lat === "number" && typeof lon === "number" && lat >= 55 && lat <= 70 && lon >= 10 && lon <= 25;
      return {
        ...(located ? { lat, lon } : {}),
        name,
        address,
        bookingUrl,
        sourceUrl,
        distanceText,
        inspectionNote,
        telephone: shortText(x["telephone"], 30) ?? "",
        verifiedOn: shortText(x["verifiedOn"], 20) ?? "",
      };
    })
    .filter((r): r is AiWorkshop => r !== null)
    .slice(0, 3);
  const o = w["origin"] as Record<string, unknown> | null | undefined;
  const label = o && typeof o === "object" ? shortText(o["label"], 80) : null;
  return {
    origin: label ? { label, kind: typeof o!["kind"] === "string" ? (o!["kind"] as string) : "" } : null,
    results,
    finderUrl,
    distanceNote: shortText(w["distanceNote"], 300) ?? "",
    directoryNote: shortText(w["directoryNote"], 300) ?? "",
    bookingNote: shortText(w["bookingNote"], 300) ?? "",
    attribution: shortText(w["attribution"], 200) ?? "",
  };
}

/** `sorting` is optional; kept only when it has a nonempty `text`. */
export function parseSorting(raw: unknown): AiSearchResponse["sorting"] {
  if (!raw || typeof raw !== "object") return undefined;
  const s = raw as Record<string, unknown>;
  const text = shortText(s["text"], 200);
  if (!text) return undefined;
  return { basis: typeof s["basis"] === "string" ? s["basis"] : "", text };
}

/* ---------- Request ---------- */

/**
 * Send one conversation turn. Plain JSON POST, no credentials and no headers
 * other than Content-Type. Throws AiSearchError on any failure, with
 * `diagnostics` describing what the browser saw (also logged to the console).
 *
 * The only thing that cancels the request early is our own time limit
 * (`timeoutMs`, default AI_SEARCH_TIMEOUT_MS) or an explicit caller signal.
 */
export async function sendAiSearch(
  message: string,
  conversationToken: string | null | undefined,
  options: {
    signal?: AbortSignal;
    baseUrl?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    now?: () => number;
    log?: (diagnostics: AiRequestDiagnostics) => void;
  } = {},
): Promise<AiSearchResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());
  const log =
    options.log ??
    ((d: AiRequestDiagnostics) => console.warn("[Bilval AI-sök] Förfrågan misslyckades", d));
  const url = apiUrl(AI_SEARCH_PATH, options.baseUrl ?? BILVAL_API_BASE_URL);
  const timeoutMs = options.timeoutMs ?? AI_SEARCH_TIMEOUT_MS;
  const startedAt = now();

  const fail = (
    error: AiSearchError,
    extra: { status?: number; browserError?: string; cancelledBy?: "timeout" | null },
  ): AiSearchError => {
    error.diagnostics = {
      url,
      method: "POST",
      durationMs: Math.max(0, Math.round(now() - startedAt)),
      status: extra.status,
      browserError: extra.browserError,
      cancelledBy: extra.cancelledBy ?? null,
      browserOnline: isOnline(),
    };
    log(error.diagnostics);
    return error;
  };

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort);

  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildAiSearchBody(message, conversationToken)),
      credentials: "omit",
      signal: controller.signal,
    });
  } catch (err) {
    if (options.signal?.aborted && !timedOut) throw err;
    const browserError = describeBrowserError(err);
    if (timedOut) {
      throw fail(
        new AiSearchError(
          "timeout",
          `AI-sökningen svarade inte inom ${Math.round(timeoutMs / 1000)} sekunder. Tjänsten är nåbar men kan vara överbelastad – försök igen om en stund.`,
        ),
        { browserError, cancelledBy: "timeout" },
      );
    }
    const offline = isOnline() === false;
    throw fail(
      new AiSearchError(
        "connection",
        offline
          ? "Din enhet verkar sakna internetanslutning. Kontrollera uppkopplingen och försök igen."
          : "Vi fick ingen kontakt med AI-sökningen. Tjänsten kan vara avstängd, ha bytt adress eller inte tillåta den här webbplatsen.",
      ),
      { browserError },
    );
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", onAbort);
  }

  const body = await readJson(res);
  if (!res.ok) {
    throw fail(
      errorFromResponse(res.status, body, parseRetryAfter(res.headers.get("Retry-After"))),
      { status: res.status },
    );
  }

  const parsed = parseAiSearchResponse(body);
  if (!parsed) {
    throw fail(
      new AiSearchError("server", "AI-sökningen skickade ett oväntat svar.", {
        status: res.status,
      }),
      { status: res.status },
    );
  }
  return parsed;
}

/* ---------- Profile labels ---------- */

const FIELD_LABELS: Record<string, string> = {
  max_price_sek: "Högsta pris",
  location: "Ort",
  fuel_type: "Bränsle",
  transmission: "Växellåda",
  body_type: "Kaross",
  max_mileage_km: "Högsta miltal",
  min_year: "Årsmodell från",
  min_seats: "Sittplatser",
  towbar_fitted: "Dragkrok",
  drivetrain: "Drivning",
  space_requirements: "Utrymme",
  driving: "Körvanor",
  driving_habits: "Körvanor",
};

export const ANSWERED_LABELS: Record<string, string> = {
  budget: "Budget",
  location: "Ort",
  driving: "Körvanor",
  space: "Utrymme",
  fuel: "Bränsle",
  transmission: "Växellåda",
  charging: "Laddning",
  journeys: "Längre resor",
  passengers: "Antal personer",
  use: "Användning",
};

export function requirementLabel(field: string): string {
  return FIELD_LABELS[field] ?? field.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/* ---------- What a reply shows ---------- */

/** The contract returns at most five entries per list; never show more. */
export const MAX_CARDS_PER_LIST = 5;

/** Statuses that may carry car cards. Unknown statuses never show cars. */
const RESULT_STATUSES = new Set<AiStatus>(["matches", "needs_verification"]);

/** Fields the backend checks against listing data (enum/city values or one number). */
const ENUM_FIELDS: Record<string, keyof Listing> = {
  fuel_type: "fuel_type",
  transmission: "transmission",
  body_type: "body_type",
  drivetrain: "drivetrain",
  location: "location",
};

/**
 * The first essential requirement that the listing's own data plainly
 * contradicts (e.g. price above the budget ceiling, diesel when only petrol is
 * required), or null. Missing listing values are unknown, never a
 * contradiction. Preferences are never treated as contradictions.
 */
export function knownContradiction(listing: Listing, requirements: AiRequirement[]): AiRequirement | null {
  for (const req of requirements) {
    if (req.priority !== "essential") continue;
    const values = req.values.map((v) => v.trim()).filter(Boolean);
    if (!values.length) continue;
    const num = Number(values[0]);
    const numeric = values.length === 1 && Number.isFinite(num);
    if (req.field === "max_price_sek" && numeric && typeof listing.price_sek === "number") {
      // A known mandatory fee is part of what the buyer pays.
      if (comparablePriceSek(listing) > num) return req;
    } else if (req.field === "max_mileage_km" && numeric && typeof listing.mileage_km === "number") {
      if (listing.mileage_km > num) return req;
    } else if (req.field === "min_year" && numeric && typeof listing.year === "number") {
      if (listing.year < num) return req;
    } else if (req.field in ENUM_FIELDS) {
      const actual = listing[ENUM_FIELDS[req.field]!];
      if (typeof actual !== "string" || !actual.trim()) continue;
      const a = actual.trim().toLowerCase();
      if (!values.some((v) => v.toLowerCase() === a)) return req;
    }
  }
  return null;
}

/**
 * Limitations are shown whenever the backend supplies them, even while a
 * question is active, so the visitor reads them before answering. Car cards
 * wait until `questions` is empty and only appear for a result status.
 *
 * Verified `matches` and unchecked `candidates` stay separate (a mixed reply
 * shows both). Each list keeps the backend's order and its five-card cap. A car
 * whose listing data contradicts an essential requirement is withheld rather
 * than shown as unchecked (or verified); a car in both lists shows once, as a
 * match. `withheld` counts the cars not shown for a contradiction.
 */
export function visibleResults(r: AiSearchResponse): {
  matches: AiMatch[];
  candidates: AiMatch[];
  limitations: string[];
  withheld: number;
} {
  const show = r.questions.length === 0 && RESULT_STATUSES.has(r.status);
  if (!show) return { matches: [], candidates: [], limitations: r.limitations, withheld: 0 };
  const reqs = r.profile.requirements;
  let withheld = 0;
  const keep = (list: AiMatch[]) =>
    list.slice(0, MAX_CARDS_PER_LIST).filter((m) => {
      if (!knownContradiction(m.listing, reqs)) return true;
      withheld += 1;
      return false;
    });
  const matchIds = new Set(r.matches.slice(0, MAX_CARDS_PER_LIST).map((m) => m.listing.id));
  const matches = keep(r.matches);
  const candidates = keep(r.candidates.filter((c) => !matchIds.has(c.listing.id)));
  return { matches, candidates, limitations: r.limitations, withheld };
}
