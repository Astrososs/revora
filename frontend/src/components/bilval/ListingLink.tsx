import { ExternalLink, LinkIcon, TriangleAlert } from "lucide-react";

import { listingLink, type Listing } from "@/lib/listings";

/**
 * "Öppna annons hos handlaren": the listing's own source_url in a new tab, or a plain note when
 * there is no usable link or the advert is already known to be removed.
 */
export function ListingLink({
  car,
  className = "",
}: {
  car: Pick<Listing, "source_url" | "photo_status">;
  className?: string;
}) {
  const link = listingLink(car);
  if (link.kind === "link") {
    return (
      <a
        href={link.href}
        target="_blank"
        rel="noopener noreferrer"
        className={`inline-flex items-center gap-1.5 rounded text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className}`}
      >
        <ExternalLink className="size-3.5 shrink-0" aria-hidden />
        Öppna annons hos handlaren
        <span className="sr-only"> (öppnas i en ny flik)</span>
      </a>
    );
  }
  return (
    <span className={`inline-flex items-center gap-1.5 text-sm text-muted-foreground ${className}`}>
      {link.kind === "removed" ? (
        <TriangleAlert className="size-3.5 shrink-0 text-warning" aria-hidden />
      ) : (
        <LinkIcon className="size-3.5 shrink-0" aria-hidden />
      )}
      {link.kind === "removed" ? "Annonsen kan vara borttagen" : "Annonslänk saknas"}
    </span>
  );
}
