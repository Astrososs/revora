/** Shared shapes. Unknown specifications are null, never guessed. */

export type Fuel = "petrol" | "diesel" | "hybrid" | "plug_in_hybrid" | "electric";
export type Gearbox = "automatic" | "manual";
export type Drivetrain = "four_wheel_drive" | "two_wheel_drive";

export interface Evidence { verification?: string; value?: unknown; evidence?: {source_url?: string; source_path?: string; raw_value?: unknown}[] }

/**
 * Where the dealer has the car, resolved once while building the snapshot from the listing's own
 * captured address or city and reviewed coordinates. "city" is an approximate position. Null when
 * it cannot be located; never inferred from the dealer name.
 */
export interface DealerLocation {
  precision: "address" | "city"; lat: number; lon: number; label: string; source: string;
  /** When the location was checked on the advert, if after the original capture. */
  checked_at?: string;
  evidence?: {source_url: string; source_path: string; raw_value: unknown; collected_at: string};
}

export interface Photo { file: string; content_type: string; bytes: number; sha256: string; source_image_url: string; retrieved_at: string }

export interface Car {
  id: string;
  source_listing_id: string;
  source_url: string;
  captured_at: string;
  title: string;
  make: string;
  model: string;
  variant: string | null;
  year: number | null;
  price_sek: number | null;
  price_type: string | null;
  mileage_km: number | null;
  fuel_type: Fuel | null;
  transmission: Gearbox | null;
  body_type: string | null;
  drivetrain: Drivetrain | null;
  seats_count: number | null;
  /** "total_seating_positions" only when the source's structured seat field counts every seat. */
  seats_count_basis: "total_seating_positions" | null;
  seats_include_driver: boolean | null;
  towbar_fitted: boolean | null;
  towbar_retrofit_available: boolean | null;
  dealer_name: string | null;
  dealer_branch: string | null;
  location: string | null;
  photos: Photo[];
  photo_status: "retrieved" | "listing_removed" | "identity_mismatch" | "not_retrieved";
  /** Absent in snapshots built before dealer locations were resolved; treated as null. */
  dealer_location?: DealerLocation | null;
  evidence: Record<string, Evidence>;
  /** Expanded inventory only; absent means the frozen Riddermark snapshot. */
  source?: string;
  /** "incl_vat" or "margin_scheme" when price_type is "fixed"; never an excluding-VAT price. */
  price_vat?: string | null;
  /** A mandatory fee the buyer pays on top of price_sek (Kvdbil's förmedlingsavgift); budgets include it. */
  buyer_fee_sek?: number | null;
  /** Possible cross-source duplicates, flagged and never merged. */
  possible_duplicates?: {id: string; reason: string}[];
}

export type Field = "max_price_sek" | "min_seats" | "towbar_fitted" | "drivetrain" | "fuel_type" | "transmission"
  | "body_type" | "max_mileage_km" | "min_year";
export type Priority = "essential" | "preference";
export interface Requirement { field: Field; values: string[]; priority: Priority }

export type FactField = "children" | "passengers" | "daily_distance_km" | "home_charging" | "driving_pattern";
export interface Fact { field: FactField; value: string }

/** Topics the adviser can ask about, in order of relevance. */
export type Topic = "use" | "space" | "driving" | "charging" | "budget";

/** The one authoritative customer profile. */
export interface Profile {
  requirements: Requirement[];
  facts: Fact[];
  /** Topics answered, including "vet inte"/declined, so they are not asked again. */
  answered: Topic[];
  budgetMode?: "unrestricted";
}

export type EvidenceStatus = "satisfied" | "contradicted" | "unknown";
