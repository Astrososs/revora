import { Gauge, MapPin, Store, Fuel, Cog } from "lucide-react";

import { CarPhotoGallery } from "./CarPhotoGallery";
import { CompareButton } from "./Compare";
import { ListingLink } from "./ListingLink";

import {
  bodyLabel,
  formatMileageMil,
  fuelLabel,
  transmissionLabel,
  type Listing,
} from "@/lib/listings";
import { CarPrice } from "@/components/bilval/CarPrice";

export function CarCard({ car, index }: { car: Listing; index: number }) {
  const body = bodyLabel(car.body_type);
  return (
    <article
      className="surface-light animate-card-in group flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-card transition-shadow duration-300 hover:shadow-card-hover"
      style={{ animationDelay: `${Math.min(index, 11) * 35}ms` }}
    >
      <CarPhotoGallery
        urls={car.image_urls}
        alt={`${car.make} ${car.model}`}
        className="aspect-[4/3] w-full border-b border-border"
      />
      <div className="relative flex items-end justify-between gap-3 border-b border-border bg-secondary px-5 pb-4 pt-5">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {car.make}
          </p>
          <h3 className="font-display mt-1 truncate text-3xl leading-none text-foreground">
            {car.model}
            {car.variant ? (
              <span className="ml-2 font-sans text-base text-muted-foreground">{car.variant}</span>
            ) : null}
          </h3>
        </div>
        <YearPlate year={car.year} />
      </div>

      <div className="flex flex-1 flex-col px-5 pb-5 pt-4">
        <div className="flex items-baseline justify-between gap-3">
          <CarPrice car={car} className="tabular text-2xl font-semibold tracking-tight text-foreground" />
          {body ? (
            <span className="rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground">
              {body}
            </span>
          ) : null}
        </div>

        <dl className="mt-4 grid grid-cols-3 gap-2 text-sm">
          <Spec icon={<Gauge />} label="Miltal" value={formatMileageMil(car.mileage_km)} />
          <Spec icon={<Fuel />} label="Bränsle" value={fuelLabel(car.fuel_type)} />
          <Spec icon={<Cog />} label="Växellåda" value={transmissionLabel(car.transmission)} />
        </dl>

        <div className="mt-auto flex flex-col gap-1.5 border-t border-border pt-4 text-sm text-muted-foreground">
          <p className="flex items-center gap-2 truncate">
            <Store className="size-4 shrink-0" aria-hidden />
            <span className="sr-only">Handlare: </span>
            <span className="truncate">{car.dealer_name ?? "Okänd handlare"}</span>
          </p>
          <p className="flex items-center gap-2">
            <MapPin className="size-4 shrink-0" aria-hidden />
            <span className="sr-only">Ort: </span>
            {car.location ?? "Okänd ort"}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <ListingLink car={car} />
            <CompareButton listing={car} origin="bilar" />
          </div>
        </div>
      </div>
    </article>
  );
}

function Spec({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-md bg-muted px-2.5 py-2">
      <dt className="flex items-center gap-1 text-[0.7rem] uppercase tracking-wider text-muted-foreground [&_svg]:size-3">
        {icon}
        {label}
      </dt>
      <dd className="tabular mt-0.5 truncate font-medium text-foreground">{value}</dd>
    </div>
  );
}

/** Small nod to a Swedish registration plate, showing model year. */
function YearPlate({ year }: { year: number }) {
  return (
    <div
      className="flex shrink-0 overflow-hidden rounded-[4px] border border-foreground/70 bg-plate text-foreground"
      aria-label={`Årsmodell ${year}`}
    >
      <span className="flex w-3 items-end justify-center bg-plate-band pb-0.5 text-[0.45rem] font-bold text-primary-foreground">
        S
      </span>
      <span className="tabular px-2 py-0.5 text-sm font-semibold tracking-wider">{year}</span>
    </div>
  );
}
