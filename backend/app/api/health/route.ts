export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Liveness only: no inventory read, no provider call.
export function GET() {
  return Response.json({status: "ok"}, {headers: {"Cache-Control": "no-store"}});
}
