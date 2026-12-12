import { handlePhoto } from "../../../../../server/listings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, {params}: {params: Promise<{listing: string; file: string}>}) {
  const {listing, file} = await params;
  return handlePhoto(request, listing, file);
}
