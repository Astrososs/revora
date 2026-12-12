import { useEffect, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Check, GitCompareArrows, Plus, TriangleAlert, X } from "lucide-react";

import { CarPhoto } from "./CarPhoto";
import { CarPrice } from "./CarPrice";
import { ListingLink } from "./ListingLink";
import { DialogOverlay, DialogPortal } from "@/components/ui/dialog";
import type { AiRequirement } from "@/lib/ai-search";
import { requirementChip } from "@/lib/ai-search-format";
import {
  addToCompare,
  clearCompare,
  MAX_COMPARE,
  removeFromCompare,
  useCompare,
  type CompareAiTexts,
  resolveEntries,
  type CompareEntry,
  type CompareStatus as Status,
} from "@/lib/compare";
import { compareRows, pricesDiffer, UNKNOWN } from "@/lib/compare-rows";
import { fetchListings, type Listing } from "@/lib/listings";

const carName = (l: Listing | null, fallback = "Okänd bil") => (l ? `${l.make} ${l.model}` : fallback);

/* ---------- "Jämför" on a card ---------- */

export function CompareButton({ listing, origin, ai }: { listing: Listing; origin: "bilar" | "ai"; ai?: CompareAiTexts }) {
  const entries = useCompare();
  const selected = entries.some((e) => e.id === listing.id);
  const full = !selected && entries.length >= MAX_COMPARE;
  const name = carName(listing);
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={full}
      title={full ? `Du kan jämföra högst ${MAX_COMPARE} bilar. Ta bort en bil först.` : undefined}
      // A toggle: the name stays the same and aria-pressed says whether the car is selected.
      aria-label={full ? `Jämför ${name} (högst ${MAX_COMPARE} bilar är redan valda)` : `Jämför ${name}`}
      onClick={() => (selected ? removeFromCompare(listing.id) : addToCompare(listing, origin, ai))}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${
        selected ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-muted"
      }`}
    >
      {selected ? <Check className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />}
      {selected ? "Vald" : "Jämför"}
    </button>
  );
}

/* ---------- Selection tray ---------- */

/**
 * The selected cars (up to three) with remove, "Rensa" and "Jämför". `fixed` keeps it at the
 * bottom of the window (Bilar); `inline` places it in the page flow (above Fråga Revora's composer).
 * `context` decides whether the comparison may show the customer's priorities.
 */
export function CompareTray({ variant, context, requirements = [] }: { variant: "fixed" | "inline"; context: "bilar" | "ai"; requirements?: AiRequirement[] }) {
  const entries = useCompare();
  const [open, setOpen] = useState(false);
  if (!entries.length) return null;
  const bar = (
    <div
      role="region"
      aria-label="Valda bilar att jämföra"
      data-testid="compare-tray"
      className={`surface-light flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 shadow-card ${variant === "fixed" ? "mx-auto max-w-6xl" : "mb-3"}`}
    >
      <p className="tabular text-sm font-semibold text-foreground">
        Jämför {entries.length} av {MAX_COMPARE}
      </p>
      <ul className="flex min-w-0 flex-1 flex-wrap gap-1.5">
        {entries.map((e) => (
          <li key={e.id} className="inline-flex max-w-full items-center gap-1 rounded-full bg-secondary py-0.5 pl-3 pr-1 text-sm">
            <span className="truncate">{carName(e.listing, "Okänd bil")}</span>
            <button
              type="button"
              aria-label={`Ta bort ${carName(e.listing, "bilen")} från jämförelsen`}
              onClick={() => removeFromCompare(e.id)}
              className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2">
        <button type="button" onClick={clearCompare} className="rounded-full px-3 py-1 text-sm font-medium text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Rensa
        </button>
        <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
          <DialogPrimitive.Trigger asChild>
            <button
              type="button"
              disabled={entries.length < 2}
              title={entries.length < 2 ? "Välj minst två bilar" : undefined}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            >
              <GitCompareArrows className="size-4" aria-hidden />
              {entries.length < 2 ? "Välj minst två bilar" : "Jämför"}
            </button>
          </DialogPrimitive.Trigger>
          {open ? <CompareDialog entries={entries} context={context} requirements={requirements} /> : null}
        </DialogPrimitive.Root>
      </div>
    </div>
  );
  if (variant === "inline") return bar;
  return (
    <>
      <div aria-hidden className="h-20" />
      <div className="fixed inset-x-0 bottom-0 z-40 px-3 pb-3 sm:px-6">{bar}</div>
    </>
  );
}

/* ---------- Checking the selection against the current inventory ---------- */

/** Reads every page of the current listings once; null when the inventory could not be reached. */
async function currentInventory(signal: AbortSignal): Promise<Map<string, Listing> | null> {
  try {
    const found = new Map<string, Listing>();
    for (let page = 1, pages = 1; page <= pages && page <= 20; page++) {
      const r = await fetchListings({ page }, { signal });
      r.items.forEach((l) => found.set(l.id, l));
      pages = r.totalPages;
    }
    return found;
  } catch {
    return null;
  }
}

const STATUS_NOTE: Partial<Record<Status, string>> = {
  missing: "Finns inte längre i Bilvals lager – visar uppgifterna från när du valde bilen.",
  updated: "Uppgifterna har ändrats sedan du valde bilen – visar de aktuella.",
  unreadable: "De sparade uppgifterna kunde inte läsas. Ta bort bilen och välj den igen.",
};

/* ---------- The comparison ---------- */

function CompareDialog({ entries, context, requirements }: { entries: CompareEntry[]; context: "bilar" | "ai"; requirements: AiRequirement[] }) {
  const [inventory, setInventory] = useState<Map<string, Listing> | null | undefined>(undefined);
  useEffect(() => {
    const ctrl = new AbortController();
    void currentInventory(ctrl.signal).then((m) => { if (!ctrl.signal.aborted) setInventory(m); });
    return () => ctrl.abort();
  }, []);
  const cols = resolveEntries(entries, inventory);
  const cars = cols.map((c) => c.listing);
  const rows = compareRows(cars);
  const priceDiff = pricesDiffer(cars);
  const showAi = context === "ai";
  const reqs = requirements.filter((r) => requirementChip(r));

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-testid="compare-dialog"
        aria-describedby="compare-intro"
        className="surface-light fixed inset-0 z-50 flex flex-col bg-card sm:inset-auto sm:left-1/2 sm:top-1/2 sm:max-h-[calc(100dvh-2rem)] sm:w-[min(72rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:border sm:border-border sm:shadow-card-hover"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <div>
            <DialogPrimitive.Title className="font-display text-2xl text-foreground">Jämför bilar</DialogPrimitive.Title>
            <p id="compare-intro" className="text-sm text-muted-foreground">
              Annonsernas uppgifter sida vid sida. Rader där bilarna skiljer sig är markerade. Revora rangordnar inte bilarna.
            </p>
          </div>
          <DialogPrimitive.Close aria-label="Stäng jämförelsen" className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <X className="size-5" aria-hidden />
          </DialogPrimitive.Close>
        </div>

        {/* The body scrolls up and down; only the table scrolls sideways, under its sticky labels. */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 sm:px-4">
          {inventory === undefined ? (
            <p className="px-2 pt-3 text-sm text-muted-foreground" aria-live="polite">Kontrollerar bilarna mot lagret…</p>
          ) : inventory === null ? (
            <p className="mx-2 mt-3 flex items-center gap-1.5 rounded-lg border border-warning/60 bg-warning/10 px-3 py-2 text-sm text-foreground">
              <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
              Kunde inte kontrollera bilarna mot lagret just nu. Uppgifterna är från när du valde bilarna.
            </p>
          ) : null}

          {showAi && reqs.length ? (
            <section aria-label="Dina prioriteringar" className="px-2 pt-3">
              <h3 className="text-sm font-semibold text-foreground">Dina bekräftade prioriteringar</h3>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {reqs.map((r, i) => (
                  <li key={`${r.field}-${i}`} className={`rounded-full px-3 py-1 text-xs font-medium ${r.priority === "essential" ? "bg-primary text-primary-foreground" : "border border-border bg-secondary text-foreground"}`}>
                    <span className="sr-only">{r.priority === "essential" ? "Krav: " : "Önskemål: "}</span>
                    {requirementChip(r)}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <div className="mt-3 overflow-x-auto overscroll-x-contain" data-testid="compare-scroll">
          <table className="border-separate border-spacing-0 text-sm" data-testid="compare-table">
            <caption className="sr-only">Jämförelse av {cols.length} bilar</caption>
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 z-10 w-28 min-w-28 bg-card px-2 py-2 text-left align-bottom text-xs font-medium text-muted-foreground sm:w-40 sm:min-w-40">
                  Uppgift
                </th>
                {cols.map(({ entry, listing, status }) => (
                  <th key={entry.id} scope="col" data-status={status} className="w-[14rem] min-w-[14rem] px-2 py-2 text-left align-top font-normal">
                    {listing ? <CarPhoto urls={listing.image_urls} alt={carName(listing)} className="aspect-[4/3] w-full rounded-lg" /> : null}
                    <span className="mt-2 block text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">{listing?.make ?? "Okänd bil"}</span>
                    <span className="font-display block text-xl leading-tight text-foreground">{listing?.model ?? ""}</span>
                    {STATUS_NOTE[status] ? (
                      <span className="mt-1.5 flex items-start gap-1 rounded-md bg-warning/10 px-2 py-1 text-xs text-foreground" data-testid="compare-status">
                        <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                        {STATUS_NOTE[status]}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => removeFromCompare(entry.id)}
                      className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X className="size-3" aria-hidden /> Ta bort
                      <span className="sr-only"> {carName(listing, "bilen")}</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <Row label="Pris" differs={priceDiff}>
                {cols.map(({ entry, listing }) => (
                  <Cell key={entry.id} differs={priceDiff}>
                    {listing ? <CarPrice car={listing} className="tabular text-base font-semibold text-foreground" /> : <Unknown />}
                  </Cell>
                ))}
              </Row>
              {rows.map((row) => (
                <Row key={row.key} label={row.label} differs={row.differs}>
                  {row.cells.map((cell, i) => (
                    <Cell key={cols[i]!.entry.id} differs={row.differs && cell !== null}>
                      {cell ?? <Unknown />}
                    </Cell>
                  ))}
                </Row>
              ))}
              <Row label="Annons">
                {cols.map(({ entry, listing }) => (
                  <Cell key={entry.id}>{listing ? <ListingLink car={listing} /> : <Unknown />}</Cell>
                ))}
              </Row>
              {showAi ? (
                <>
                  <AiRow label="Fördelar för dig" cols={cols} pick={(ai) => ai.insights?.pros ?? []} />
                  <AiRow label="Att tänka på" cols={cols} pick={(ai) => (ai.insights ? ai.insights.considerations : ai.compromises)} />
                  <AiRow label="Behöver kontrolleras" cols={cols} pick={(ai) => (ai.insights ? ai.insights.checks : ai.unverifiedRequirements)} />
                </>
              ) : null}
            </tbody>
          </table>
          </div>
          <p className="mt-3 px-2 text-xs text-muted-foreground">Pris och tillgänglighet måste bekräftas med handlaren.</p>
        </div>
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function Row({ label, differs = false, children }: { label: string; differs?: boolean; children: React.ReactNode }) {
  return (
    <tr data-differs={differs || undefined}>
      <th scope="row" className="sticky left-0 z-10 border-t border-border bg-card px-2 py-2 text-left align-top text-xs font-medium text-muted-foreground">
        {label}
        {differs ? (
          <span className="mt-1 block w-fit rounded-full bg-primary/10 px-1.5 py-0.5 text-[0.65rem] font-semibold text-primary">Skiljer sig</span>
        ) : null}
      </th>
      {children}
    </tr>
  );
}

function Cell({ differs = false, children }: { differs?: boolean; children: React.ReactNode }) {
  return <td className={`border-t border-border px-2 py-2 align-top text-foreground ${differs ? "bg-primary/5" : ""}`}>{children}</td>;
}

function Unknown() {
  return <span className="text-muted-foreground">{UNKNOWN}</span>;
}

function AiRow({ label, cols, pick }: { label: string; cols: ReturnType<typeof resolveEntries>; pick: (ai: CompareAiTexts) => string[] }) {
  return (
    <Row label={label}>
      {cols.map(({ entry }) => {
        const items = entry.ai ? pick(entry.ai) : null;
        return (
          <Cell key={entry.id}>
            {items === null ? (
              <span className="text-muted-foreground">Vald från Bilar – inga personliga punkter.</span>
            ) : items.length ? (
              <ul className="list-disc space-y-0.5 pl-4">
                {items.map((t, i) => <li key={i}>{t}</li>)}
              </ul>
            ) : (
              <span className="text-muted-foreground">Inget att visa.</span>
            )}
          </Cell>
        );
      })}
    </Row>
  );
}
