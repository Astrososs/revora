import { handleListingsMap } from "../../../../server/listings";
import { headers, json, originAllowed } from "../../../../server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleListingsMap(request);
}

export function OPTIONS(request: Request) {
  if (!originAllowed(request)) return json(request, {code: "ORIGIN_DENIED", error: "Ursprunget är inte tillåtet."}, 403, "GET");
  return new Response(null, {status: 204, headers: headers(request, "GET")});
}
