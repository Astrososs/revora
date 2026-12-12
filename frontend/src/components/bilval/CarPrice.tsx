import { TriangleAlert } from "lucide-react";

import { formatPriceSek, priceView, type Listing } from "@/lib/listings";

/**
 * A car's price on every surface (Bilar cards, AI cards, the details popup, map previews), from the
 * backend's structured pricing only:
 * - a known mandatory fee: the total prominently, "Annonspris … + <fee> …" as the breakdown;
 * - VAT not stated: the advertised price, marked as not confirmed (never as within a budget);
 * - otherwise: the advertised price exactly as before.
 * `className` styles the main amount; `srLabel` is read before it by screen readers.
 */
export function CarPrice({
  car,
  className,
  srLabel,
  noteClassName = "mt-0.5 text-xs text-muted-foreground",
}: {
  car: Pick<Listing, "price_sek" | "pricing">;
  className?: string;
  srLabel?: string;
  noteClassName?: string;
}) {
  const view = priceView(car);
  if (view.kind === "total") {
    return (
      <div data-testid="car-price" data-price-kind="total">
        <p className={className}>
          {srLabel ? <span className="sr-only">{srLabel}</span> : null}
          {formatPriceSek(view.totalSek)}
          <span className="ml-1.5 text-sm font-medium text-muted-foreground">totalt</span>
        </p>
        {/* Each part stays on one line, so an amount never breaks between its digits. */}
        <p className={noteClassName}>
          <span className="whitespace-nowrap">Annonspris {formatPriceSek(view.advertisedSek)}</span>
          {view.fees.map((f) => (
            <span key={f.label}>
              {" "}
              <span className="whitespace-nowrap">
                + {f.label.toLocaleLowerCase("sv-SE")} {formatPriceSek(f.amountSek)}
              </span>
            </span>
          ))}
        </p>
      </div>
    );
  }
  if (view.kind === "vat_unclear") {
    return (
      <div data-testid="car-price" data-price-kind="vat_unclear">
        <p className={className}>
          {srLabel ? <span className="sr-only">{srLabel}</span> : null}
          {formatPriceSek(view.advertisedSek)}
        </p>
        <p className={`${noteClassName} inline-flex items-center gap-1`}>
          <TriangleAlert className="size-3.5 shrink-0 text-warning" aria-hidden />
          Momsen framgår inte – priset är inte bekräftat
        </p>
      </div>
    );
  }
  return (
    <p className={className} data-testid="car-price" data-price-kind="plain">
      {srLabel ? <span className="sr-only">{srLabel}</span> : null}
      {formatPriceSek(view.advertisedSek)}
    </p>
  );
}
