import { ModelUnavailable } from "./ai";
import { newState, runTurn, TurnLimit, type Deps, type State } from "./conversation";
import { ApiError, failure, json, originAllowed, rateLimit, readSearchBody } from "./http";
import { loadSnapshot, publicCar } from "./inventory";
import { configured, decode, encode, InvalidConversation } from "./token";

/** The /api/ai-search handler, separated from Next.js so tests run the same code path. */
let active = 0;

export function baseUrl(request: Request): string {
  return process.env.BILVAL_PUBLIC_BASE_URL?.replace(/\/+$/, "") || new URL(request.url).origin;
}

export function defaultDeps(request: Request): Deps {
  const snapshot = loadSnapshot();
  const base = baseUrl(request);
  return {inventory: () => snapshot.listings, toPublic: car => publicCar(car, base), notice: snapshot.notice};
}

export async function handleSearch(request: Request, deps?: Deps): Promise<Response> {
  if (!originAllowed(request)) return json(request, {code: "ORIGIN_DENIED", error: "Ursprunget är inte tillåtet."}, 403);
  if (active >= 2) return json(request, {code: "BUSY", error: "AI-sökningen är upptagen. Försök strax igen."}, 503, "POST", 5);
  active++;
  try {
    const body = await readSearchBody(request);
    if (!configured()) throw new ApiError("AI_NOT_CONFIGURED", "AI-sökningen är inte konfigurerad.", 503);
    rateLimit("ai-search", Number(process.env.BILVAL_RATE_PER_MINUTE ?? 20), Number(process.env.BILVAL_RATE_PER_DAY ?? 500));
    const state = body.conversationToken ? decode<State>(body.conversationToken) : newState();
    const result = await runTurn(body.message, state, deps ?? defaultDeps(request));
    return json(request, {...result.response, conversationToken: encode(result.state), expiresAt: new Date(result.state.expiresAt).toISOString()});
  } catch (error) {
    if (error instanceof ApiError) return failure(request, error);
    if (error instanceof InvalidConversation) return json(request, {code: "INVALID_CONVERSATION", error: error.message}, 400);
    if (error instanceof TurnLimit) return json(request, {code: "TURN_LIMIT", error: "Samtalet har nått sitt maxantal svar. Börja en ny sökning."}, 409);
    if (error instanceof ModelUnavailable) return json(request, {code: "AI_UNAVAILABLE", error: "Ditt svar kunde inte tolkas just nu. Försök igen – dina tidigare svar finns kvar."}, 502);
    // Never return or log request text, tokens, keys or provider details.
    return json(request, {code: "SEARCH_UNAVAILABLE", error: "AI-sökningen är tillfälligt otillgänglig."}, 503);
  } finally { active--; }
}
