import { useSyncExternalStore } from "react";

import type { AiInsights } from "./ai-search";
import type { Listing } from "./listings";

/**
 * Cars picked for "Jämför": at most three, kept in sessionStorage for this tab only, so a
 * selection survives moving between Bilar and Fråga Bilval. Each entry keeps the listing as it
 * was shown (and, from Fråga Bilval, that card's own backend texts). Nothing here ranks cars.
 */
export const MAX_COMPARE = 3;
const STORAGE_KEY = "bilval.compare.v1";

/** The personal texts of a Fråga Bilval card, exactly as the backend sent them. */
export interface CompareAiTexts {
  explanation: string;
  compromises: string[];
  unverifiedRequirements: string[];
  insights?: AiInsights | undefined;
}

export interface CompareEntry {
  id: string;
  origin: "bilar" | "ai";
  addedAt: string;
  /** null when the saved record could not be read; the entry is shown as unreadable. */
  listing: Listing | null;
  ai?: CompareAiTexts | undefined;
}

const isText = (v: unknown): v is string => typeof v === "string";
const texts = (v: unknown) => (Array.isArray(v) ? v.filter(isText) : []);

/** A saved listing is usable only with the fields every comparison row relies on. */
function readListing(raw: unknown): Listing | null {
  if (!raw || typeof raw !== "object") return null;
  const l = raw as Record<string, unknown>;
  if (!isText(l["id"]) || !isText(l["make"]) || !isText(l["model"]) || typeof l["price_sek"] !== "number") return null;
  return { ...(l as unknown as Listing), image_urls: texts(l["image_urls"]) };
}

function readAi(raw: unknown): CompareAiTexts | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const a = raw as Record<string, unknown>;
  const ins = a["insights"] as Record<string, unknown> | undefined;
  return {
    explanation: isText(a["explanation"]) ? a["explanation"] : "",
    compromises: texts(a["compromises"]),
    unverifiedRequirements: texts(a["unverifiedRequirements"]),
    insights: ins && typeof ins === "object" ? { pros: texts(ins["pros"]), considerations: texts(ins["considerations"]), checks: texts(ins["checks"]) } : undefined,
  };
}

function load(): CompareEntry[] {
  try {
    const raw = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(STORAGE_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(list)) return [];
    const out: CompareEntry[] = [];
    for (const item of list.slice(0, MAX_COMPARE)) {
      const e = item as Record<string, unknown>;
      if (!e || !isText(e["id"]) || out.some((x) => x.id === e["id"])) continue;
      out.push({
        id: e["id"],
        origin: e["origin"] === "ai" ? "ai" : "bilar",
        addedAt: isText(e["addedAt"]) ? e["addedAt"] : "",
        listing: readListing(e["listing"]),
        ai: readAi(e["ai"]),
      });
    }
    return out;
  } catch {
    return [];
  }
}

// Read once when the module loads (after the helpers above are defined), so a selection made
// earlier in this tab is there on every page.
let entries: CompareEntry[] = load();
const listeners = new Set<() => void>();

function save(next: CompareEntry[]) {
  entries = next;
  try {
    if (next.length) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable: the selection still works for this page */
  }
  listeners.forEach((l) => l());
}

export function useCompare(): CompareEntry[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => entries,
    // The server has no selection; hydration starts from that and then shows the tab's own.
    () => NONE,
  );
}

const NONE: CompareEntry[] = [];

export const isSelected = (id: string) => entries.some((e) => e.id === id);

/** Adds a car; returns false (and changes nothing) when three are already selected. */
export function addToCompare(listing: Listing, origin: "bilar" | "ai", ai?: CompareAiTexts): boolean {
  if (isSelected(listing.id)) return true;
  if (entries.length >= MAX_COMPARE) return false;
  save([...entries, { id: listing.id, origin, addedAt: new Date().toISOString(), listing, ...(ai ? { ai } : {}) }]);
  return true;
}

export function removeFromCompare(id: string) {
  save(entries.filter((e) => e.id !== id));
}

export function clearCompare() {
  save([]);
}

/** Test helper: re-read sessionStorage (as a new page load would). */
export function reloadCompareForTests() {
  entries = load();
  listeners.forEach((l) => l());
}

/* ---------- Checking a selection against the current inventory ---------- */

export type CompareStatus = "current" | "updated" | "missing" | "unreadable" | "unchecked";
/** A changed value in any of these marks the record as updated. */
const SAME_FIELDS = ["price_sek", "mileage_km", "pricing", "photo_status", "source_url", "year"] as const;

/** Each entry with the listing to show and whether it is current, updated, missing, unreadable or unchecked. */
export function resolveEntries(entries: CompareEntry[], inventory: Map<string, Listing> | null | undefined) {
  return entries.map((e) => {
    if (!e.listing) return { entry: e, listing: null, status: "unreadable" as CompareStatus };
    if (!inventory) return { entry: e, listing: e.listing, status: "unchecked" as CompareStatus };
    const now = inventory.get(e.id);
    if (!now) return { entry: e, listing: e.listing, status: "missing" as CompareStatus };
    const changed = SAME_FIELDS.some((f) => JSON.stringify(now[f] ?? null) !== JSON.stringify(e.listing![f] ?? null));
    return { entry: e, listing: now, status: (changed ? "updated" : "current") as CompareStatus };
  });
}
