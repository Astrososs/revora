import type { MapPlace } from "@/lib/map-data";

/** Tile source and pin markup for MapView; kept apart so MapView only exports a component. */

export const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>';

const SVG = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
/** Lucide "car" and "wrench". */
const CAR = SVG(
  '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
);
const WRENCH = SVG(
  '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
);

/** Dealers: round, forest green, car icon. Workshops: square, ochre, wrench. Approximate: dashed outline. */
export function pinHtml(place: MapPlace, selected: boolean): string {
  const dealer = place.kind === "dealer";
  const count = dealer && place.cars.length > 1 ? place.cars.length : 0;
  const shape = dealer
    ? "rounded-full bg-primary text-primary-foreground"
    : "rounded-md bg-warning text-warning-foreground";
  const approx = place.approximate
    ? " outline-2 outline-dashed outline-offset-2 outline-primary opacity-90"
    : "";
  const ring = selected ? " ring-4 ring-foreground/30 scale-110" : "";
  const badge = count
    ? `<span class="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-foreground px-1 text-[0.7rem] font-semibold leading-none text-white">${count}</span>`
    : "";
  return `<span data-pin="${place.kind}" class="relative flex size-9 items-center justify-center border-2 border-white shadow-card transition-transform ${shape}${approx}${ring}">${dealer ? CAR : WRENCH}${badge}</span>`;
}

/**
 * Changes whenever any marker would look different: a new place, or other cars at the same
 * place (a filter change can keep a dealer's location but change its count).
 */
export function placesSignature(places: MapPlace[]): string {
  return places
    .map(
      (p) =>
        `${p.key}=${p.kind === "dealer" ? p.cars.map((c) => c.id).join(",") : p.workshop.bookingUrl}`,
    )
    .join("|");
}

export function pinTitle(place: MapPlace): string {
  if (place.kind === "workshop") return `Verkstad: ${place.label}`;
  const cars = place.cars.length === 1 ? "1 bil" : `${place.cars.length} bilar`;
  return `Handlare: ${place.label} (${cars})`;
}
