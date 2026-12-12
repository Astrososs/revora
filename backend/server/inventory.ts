import type { Car } from "./types";
import demoListings from "../data/demo-listings.json";

const listings = demoListings as Car[];

export function loadSnapshot() {
  return { listings, notice: "Fiktiva bilar för demonstration; inga riktiga annonser." };
}

export function photoFile(_listingKey: string, _name: string): { absolute: string; contentType: string } | null {
  return null;
}

/** Fee labels by source; a fee appears only when the snapshot records its amount. */
const FEE_LABEL: Record<string, string> = {kvd: "Förmedlingsavgift"};

/**
 * Structured price facts for every surface that shows a price. total_sek exists only when a
 * mandatory fee is known and the price is a fixed price with a stated VAT treatment; a missing fee
 * is never counted as zero. vat "unclear" means the price must not be read as meeting a budget.
 */
export function pricing(car: Car) {
  const fee = car.buyer_fee_sek ?? null;
  const unclear = car.price_type === "fixed_vat_unclear";
  return {
    advertised_sek: car.price_sek,
    vat: unclear ? "unclear" as const : (car.price_vat ?? null) as "incl_vat" | "margin_scheme" | null,
    fees: fee !== null ? [{kind: "buyer_fee", label: FEE_LABEL[car.source ?? ""] ?? "Avgift", amount_sek: fee}] : [],
    fee_status: fee !== null ? "known" as const : "none_stated" as const,
    total_sek: fee !== null && car.price_sek !== null && car.price_type === "fixed" ? car.price_sek + fee : null,
    confirmed: car.price_sek !== null && car.price_type === "fixed",
  };
}

/** API card shape: the frontend Listing contract plus explicit evidence fields. */
export type PublicCar = ReturnType<typeof publicCar>;
export function publicCar(car: Car, baseUrl: string) {
  return {
    id: car.id, make: car.make, model: car.model, variant: car.variant, title: car.title, year: car.year,
    price_sek: car.price_sek, mileage_km: car.mileage_km, fuel_type: car.fuel_type, transmission: car.transmission,
    body_type: car.body_type, drivetrain: car.drivetrain, seats_count: car.seats_count, seats_include_driver: car.seats_include_driver,
    towbar_fitted: car.towbar_fitted, towbar_retrofit_available: car.towbar_retrofit_available,
    dealer_name: car.dealer_name, location: car.location, is_demo: true,
    image_urls: car.photos.map(p => `${baseUrl}/api/photos/${car.source_listing_id}/${p.file.split("/").pop()}`),
    photo_status: car.photo_status, source_url: car.source_url, captured_at: car.captured_at, pricing: pricing(car),
    dealer_location: car.dealer_location ? {precision: car.dealer_location.precision, lat: car.dealer_location.lat, lon: car.dealer_location.lon,
      label: car.dealer_location.label} : null,
  };
}
