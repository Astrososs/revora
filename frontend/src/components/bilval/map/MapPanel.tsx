import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import {
  Car,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  MapPinOff,
  Wrench,
  X,
} from "lucide-react";

import { CarPhoto } from "@/components/bilval/CarPhoto";
import { ListingLink } from "@/components/bilval/ListingLink";
import {
  bodyLabel,
  formatMileageMil,
  fuelLabel,
  transmissionLabel,
} from "@/lib/listings";
import { CarPrice } from "@/components/bilval/CarPrice";
import { missingNote, type MapPlace } from "@/lib/map-data";

/** Leaflet and its CSS load only when a map is actually shown. */
const MapView = lazy(() => import("./MapView"));

const UNAVAILABLE = "Kartan kunde inte laddas just nu. Listan fungerar som vanligt.";

/** A failed map (import, Leaflet or render error) never takes the rest of the page with it. */
class MapBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * A map of dealers or workshops with its states: loading, nothing to show, unavailable.
 * Cars without a known location are never placed; `missing` says how many.
 * Mobile: the map spans the full width and the preview is a bottom sheet.
 */
export function MapPanel({
  label,
  places,
  missing = 0,
  loading = false,
  unavailable = false,
  emptyText,
  onShowList,
}: {
  label: string;
  places: MapPlace[];
  missing?: number;
  loading?: boolean;
  unavailable?: boolean;
  emptyText: string;
  /** Offered in the unavailable and empty states so the visitor can go straight back to the list. */
  onShowList?: (() => void) | undefined;
}) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [tilesFailed, setTilesFailed] = useState(false);
  const selected = places.find((p) => p.key === selectedKey) ?? null;
  const kinds = new Set(places.map((p) => p.kind));
  const anyApprox = places.some((p) => p.approximate);
  const note = missingNote(missing);

  // A marker that disappears with a filter change closes its preview.
  useEffect(() => {
    if (selectedKey && !places.some((p) => p.key === selectedKey)) setSelectedKey(null);
  }, [places, selectedKey]);

  const fallback = (
    <MapMessage
      icon={<MapPinOff className="size-6" />}
      text={UNAVAILABLE}
      onShowList={onShowList}
    />
  );

  return (
    // Mobile: edge to edge whatever the surrounding padding (margins, not a transform, so the
    // bottom sheet's position: fixed stays relative to the viewport).
    <section aria-label={label} className="mx-[calc(50%-50vw)] space-y-2 sm:mx-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 text-xs text-muted-foreground sm:px-0">
        {kinds.has("dealer") ? <Legend kind="dealer" /> : null}
        {kinds.has("workshop") ? <Legend kind="workshop" /> : null}
        {anyApprox ? (
          <span className="flex items-center gap-1.5">
            <span
              className="size-3 rounded-full outline-2 outline-dashed outline-primary"
              aria-hidden
            />
            Ungefärlig plats
          </span>
        ) : null}
        {note ? <span className="text-foreground">{note}</span> : null}
      </div>

      <div className="relative h-[65vh] min-h-80 overflow-hidden border-y border-border bg-secondary sm:h-[28rem] sm:rounded-2xl sm:border">
        {loading ? (
          <MapMessage icon={<Loader2 className="size-6 animate-spin" />} text="Laddar kartan…" />
        ) : unavailable ? (
          fallback
        ) : places.length === 0 ? (
          <MapMessage
            icon={<MapPinOff className="size-6" />}
            text={emptyText}
            onShowList={onShowList}
          />
        ) : (
          <MapBoundary fallback={fallback}>
            <Suspense
              fallback={
                <MapMessage
                  icon={<Loader2 className="size-6 animate-spin" />}
                  text="Laddar kartan…"
                />
              }
            >
              <MapView
                places={places}
                selectedKey={selectedKey}
                onSelect={setSelectedKey}
                onTileFailure={() => setTilesFailed(true)}
              />
            </Suspense>
            {tilesFailed ? (
              <p
                role="status"
                className="absolute inset-x-3 top-3 z-[1000] rounded-lg bg-card/95 px-3 py-2 text-sm text-foreground shadow-card"
              >
                Kartbilderna kunde inte hämtas. Markeringarna visas ändå, och listan fungerar som
                vanligt.
              </p>
            ) : null}
          </MapBoundary>
        )}
        {selected && !loading && !unavailable ? (
          <PlacePreview key={selected.key} place={selected} onClose={() => setSelectedKey(null)} />
        ) : null}
      </div>
    </section>
  );
}

function Legend({ kind }: { kind: "dealer" | "workshop" }) {
  return (
    <span className="flex items-center gap-1.5">
      <span
        className={`flex size-5 items-center justify-center border border-white ${
          kind === "dealer"
            ? "rounded-full bg-primary text-primary-foreground"
            : "rounded-sm bg-warning text-warning-foreground"
        }`}
        aria-hidden
      >
        {kind === "dealer" ? <Car className="size-3" /> : <Wrench className="size-3" />}
      </span>
      {kind === "dealer" ? "Handlare" : "Verkstad"}
    </span>
  );
}

function MapMessage({
  icon,
  text,
  onShowList,
}: {
  icon: ReactNode;
  text: string;
  onShowList?: (() => void) | undefined;
}) {
  return (
    <div
      role="status"
      className="flex size-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground"
    >
      <span aria-hidden>{icon}</span>
      <p className="max-w-sm text-foreground">{text}</p>
      {onShowList ? (
        <button
          type="button"
          onClick={onShowList}
          className="rounded-full border border-border bg-card px-4 py-1.5 text-sm font-medium text-foreground hover:bg-muted"
        >
          Visa listan
        </button>
      ) : null}
    </div>
  );
}

/**
 * Compact preview of one marker: a bottom sheet on mobile, a card at the map's top right from `sm` up
 * (clear of the zoom buttons and of the attribution at the bottom).
 */
export function PlacePreview({ place, onClose }: { place: MapPlace; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label={place.kind === "dealer" ? `Bilar hos ${place.label}` : place.label}
      data-testid="map-preview"
      className="surface-light fixed inset-x-0 bottom-0 z-[1100] max-h-[75vh] overflow-y-auto rounded-t-2xl border-t border-border bg-card p-4 shadow-card-hover sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-3 sm:top-3 sm:max-h-[calc(100%-3rem)] sm:w-80 sm:rounded-2xl sm:border"
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {place.kind === "dealer" ? place.label : "Mekonomen-verkstad"}
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Stäng förhandsvisningen"
          className="-m-1 rounded-full p-1 text-muted-foreground hover:bg-muted"
        >
          <X className="size-4" />
        </button>
      </div>
      {place.kind === "dealer" ? (
        <DealerPreview place={place} />
      ) : (
        <WorkshopPreview place={place} />
      )}
      {/* The sheet covers the map's own attribution on mobile, so it repeats it (OSM tile policy). */}
      <p className="mt-3 text-[0.7rem] text-muted-foreground sm:hidden">
        Karta: &copy;{" "}
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noopener"
          className="underline"
        >
          OpenStreetMap contributors
        </a>
      </p>
    </div>
  );
}

function DealerPreview({ place }: { place: Extract<MapPlace, { kind: "dealer" }> }) {
  const [index, setIndex] = useState(0);
  const [details, setDetails] = useState(false);
  const car = place.cars[Math.min(index, place.cars.length - 1)]!;
  const many = place.cars.length > 1;
  const go = (step: number) => {
    setIndex((i) => (i + step + place.cars.length) % place.cars.length);
    setDetails(false);
  };
  const body = bodyLabel(car.body_type);
  return (
    <div>
      <CarPhoto
        urls={car.image_urls}
        alt={`${car.make} ${car.model}`}
        className="aspect-[4/3] w-full rounded-xl"
      />
      <p className="mt-3 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {car.make}
      </p>
      <p className="font-display text-2xl leading-tight text-foreground">
        {car.model}
        {car.variant ? (
          <span className="ml-2 font-sans text-sm text-muted-foreground">{car.variant}</span>
        ) : null}
      </p>
      <div className="mt-1">
        <CarPrice car={car} className="tabular text-lg font-semibold text-foreground" />
      </div>
      <p className="text-sm text-muted-foreground">{car.dealer_name ?? "Okänd handlare"}</p>
      {details ? (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {(
            [
              ["Årsmodell", String(car.year)],
              ["Miltal", formatMileageMil(car.mileage_km)],
              ["Bränsle", fuelLabel(car.fuel_type)],
              ["Växellåda", transmissionLabel(car.transmission)],
              ["Kaross", body ?? "Uppgift saknas"],
              ["Plats", place.label],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="tabular font-medium text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="mt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setDetails((d) => !d)}
          aria-expanded={details}
          className="rounded-full bg-primary px-3.5 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          {details ? "Dölj detaljer" : "Visa detaljer"}
        </button>
        {many ? (
          <div className="flex items-center gap-1 text-sm text-muted-foreground">
            <button
              type="button"
              onClick={() => go(-1)}
              aria-label="Föregående bil"
              className="rounded-full p-1 hover:bg-muted"
            >
              <ChevronLeft className="size-4" />
            </button>
            <span className="tabular" aria-live="polite">
              {index + 1} av {place.cars.length}
            </span>
            <button
              type="button"
              onClick={() => go(1)}
              aria-label="Nästa bil"
              className="rounded-full p-1 hover:bg-muted"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        ) : null}
      </div>
      <ListingLink car={car} className="mt-3" />
    </div>
  );
}

function WorkshopPreview({ place }: { place: Extract<MapPlace, { kind: "workshop" }> }) {
  const w = place.workshop;
  return (
    <div>
      <p className="font-semibold text-foreground">{w.name}</p>
      <p className="text-sm text-muted-foreground">{w.address}</p>
      <p className="mt-1 text-sm text-foreground">{w.distanceText}</p>
      <a
        href={w.bookingUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90"
      >
        <ExternalLink className="size-3.5" aria-hidden /> Boka eller läs mer
      </a>
    </div>
  );
}
