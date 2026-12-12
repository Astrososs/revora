import { handleSearch } from "../../../server/search";
import { headers, json, originAllowed } from "../../../server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export function POST(request: Request) {
  return handleSearch(request);
}

export function OPTIONS(request: Request) {
  if (!originAllowed(request)) return json(request, {code: "ORIGIN_DENIED", error: "Ursprunget är inte tillåtet."}, 403);
  return new Response(null, {status: 204, headers: headers(request, "POST")});
}
