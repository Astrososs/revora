import { liveAi } from "../../../server/ai";
import { loadSnapshot } from "../../../server/inventory";
import { configured } from "../../../server/token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Ready when the snapshot validates and conversations can be encrypted. No network or provider call.
export function GET() {
  try {
    const snapshot = loadSnapshot();
    if (!configured()) throw new Error("secret");
    return Response.json({status: "ready", inventory: {listings: snapshot.listings.length, photos: snapshot.listings.reduce((n, c) => n + c.photos.length, 0)},
      ai: liveAi() ? "live" : "offline"}, {headers: {"Cache-Control": "no-store"}});
  } catch {
    return Response.json({status: "not_ready"}, {status: 503, headers: {"Cache-Control": "no-store"}});
  }
}
