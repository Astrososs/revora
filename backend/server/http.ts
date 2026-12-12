/** CORS, JSON responses, request limits. Same codes and status mapping the existing frontend handles. */

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number, public retryAfter?: number) { super(message); }
}

const DEFAULT_ORIGINS = "http://127.0.0.1:5173,http://localhost:5173";
const origins = () => (process.env.BILVAL_ALLOWED_ORIGINS ?? DEFAULT_ORIGINS).split(",").map(s => s.trim()).filter(Boolean);
export function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin || origins().includes(origin);
}

export function headers(request: Request, method: "GET" | "POST"): Headers {
  const h = new Headers({"Cache-Control": "no-store", "Vary": "Origin", "X-Content-Type-Options": "nosniff"});
  const origin = request.headers.get("origin");
  if (origin && originAllowed(request)) {
    h.set("Access-Control-Allow-Origin", origin);
    h.set("Access-Control-Allow-Methods", `${method}, OPTIONS`);
    h.set("Access-Control-Allow-Headers", "Content-Type");
    h.set("Access-Control-Expose-Headers", "Retry-After");
  }
  return h;
}

export function json(request: Request, body: unknown, status = 200, method: "GET" | "POST" = "POST", retryAfter?: number) {
  const h = headers(request, method);
  if (retryAfter) h.set("Retry-After", String(retryAfter));
  return Response.json(body, {status, headers: h});
}

export const failure = (request: Request, error: ApiError, method: "GET" | "POST" = "POST") =>
  json(request, {code: error.code, error: error.message}, error.status, method, error.retryAfter);

/** Per-process limits: a short burst window and a daily cap. Nothing is persisted or written to a database. */
const windows = new Map<string, number[]>();
export function rateLimit(bucket: string, perMinute: number, perDay: number, now = Date.now()) {
  const hits = (windows.get(bucket) ?? []).filter(t => now - t < 86_400_000);
  const recent = hits.filter(t => now - t < 60_000);
  if (recent.length >= perMinute) throw new ApiError("RATE_LIMITED", "Du har skickat många meddelanden på kort tid. Vänta en stund.", 429, Math.ceil((60_000 - (now - recent[0])) / 1000));
  if (hits.length >= perDay) throw new ApiError("RATE_LIMITED", "Dagens gräns för AI-sökningen är nådd.", 429, Math.ceil((86_400_000 - (now - hits[0])) / 1000));
  hits.push(now);
  windows.set(bucket, hits);
}
export const resetRateLimits = () => windows.clear();

const MAX_BYTES = 32_768;
export async function readSearchBody(request: Request): Promise<{message: string; conversationToken?: string}> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") throw new ApiError("INVALID_CONTENT_TYPE", "Skicka JSON med Content-Type application/json.", 415);
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BYTES) throw new ApiError("BODY_TOO_LARGE", "För stor förfrågan.", 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(text); } catch { throw new ApiError("INVALID_REQUEST", "Förfrågan måste innehålla giltig JSON.", 400); }
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !["message", "conversationToken"].includes(k))
      || typeof body.message !== "string" || !body.message.trim() || body.message.length > 2000
      || (body.conversationToken !== undefined && (typeof body.conversationToken !== "string" || !body.conversationToken || body.conversationToken.length > 24000)))
    throw new ApiError("INVALID_REQUEST", "Ange ett meddelande med 1–2000 tecken och en giltig konversationstoken om du fortsätter.", 400);
  return {message: body.message.trim(), conversationToken: body.conversationToken as string | undefined};
}
