import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { List, Loader2, Map as MapIcon } from "lucide-react";

import { CarCard } from "@/components/bilval/CarCard";
import { Filters } from "@/components/bilval/Filters";
import { EmptyState, ErrorState, ListingsSkeleton } from "@/components/bilval/ListingStates";
import { Pager } from "@/components/bilval/Pager";
import { RoutesBackground } from "@/components/bilval/RoutesBackground";
import { SiteNav } from "@/components/bilval/SiteNav";
import { MapPanel } from "@/components/bilval/map/MapPanel";
import { parseListingSearch } from "@/lib/listing-search";
import { fetchListings, formatNumber, type ListingFilters, type ListingsError } from "@/lib/listings";
import { dealerPlaces, fetchListingsMap } from "@/lib/map-data";
import { CompareTray } from "@/components/bilval/Compare";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): ListingFilters => parseListingSearch(search),
  head: () => ({
    meta: [
      { title: "Revora – sök begagnade bilar" },
      {
        name: "description",
        content: "Sök bland begagnade bilar. Filtrera på bränsle, växellåda, pris och miltal.",
      },
      { property: "og:title", content: "Revora – sök begagnade bilar" },
      {
        property: "og:description",
        content: "Sök bland begagnade bilar. Filtrera på bränsle, växellåda, pris och miltal.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const filters = Route.useSearch();
  const navigate = Route.useNavigate();
  const resultsRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const query = useQuery({
    queryKey: ["listings", filters],
    queryFn: ({ signal }) => fetchListings(filters, { signal }),
    placeholderData: keepPreviousData,
    // Retry a dropped connection once; never auto-retry timeouts, limits or HTTP errors.
    retry: (count, error) => count < 1 && (error as ListingsError).kind === "connection",
    staleTime: 30_000,
  });

  // The list is the default; the map (and its data) loads only when the visitor opens it.
  const [view, setView] = useState<"list" | "map">("list");
  const mapFilters = { ...filters, page: undefined };
  const mapQuery = useQuery({
    queryKey: ["listings-map", mapFilters],
    queryFn: ({ signal }) => fetchListingsMap(mapFilters, { signal }),
    enabled: view === "map",
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 30_000,
  });
  const map = mapQuery.data ? dealerPlaces(mapQuery.data.items) : null;

  const hasFilters = Boolean(
    filters.q || filters.fuel || filters.transmission || filters.max_price || filters.max_mil,
  );

  const reset = () => navigate({ search: {} });
  const setPage = (page: number) => {
    navigate({ search: (prev) => ({ ...prev, page: page > 1 ? page : undefined }) });
  };

  // Scroll back to the results when the page changes.
  const prevPage = useRef(filters.page);
  useEffect(() => {
    if (prevPage.current !== filters.page) {
      resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      prevPage.current = filters.page;
    }
  }, [filters.page]);

  const data = query.data;
  const showSkeleton = query.isPending;
  const refreshing = query.isFetching && !query.isPending;

  return (
    <div className="min-h-screen">
      <header className="relative isolate overflow-hidden bg-hero text-hero-foreground">
        <RoutesBackground variant="dark" quietRef={headingRef} />
        <div className="relative">
          <SiteNav />
        </div>
        <div className="relative mx-auto max-w-6xl px-4 pb-20 pt-8 sm:px-6 sm:pt-12">
          <h1 ref={headingRef} className="font-display max-w-2xl text-5xl leading-[1.02] sm:text-6xl">
            Hitta din nästa bil <em className="text-hero-accent">utan krångel.</em>
          </h1>
          <p className="mt-4 max-w-xl text-hero-muted">
            Sök bland begagnade bilar hos handlare runt om i Sverige.
          </p>
        </div>
      </header>

      <main className="relative z-10 mx-auto -mt-12 max-w-6xl px-4 pb-20 sm:px-6">
        <Filters
          filters={filters}
          onChange={(patch) =>
            navigate({ search: (prev) => ({ ...prev, ...patch, page: undefined }) })
          }
          onReset={reset}
        />

        <div ref={resultsRef} className="scroll-mt-6 pt-8">
          <div className="mb-5 flex min-h-6 items-center justify-between gap-3 text-sm">
            <p className="text-muted-foreground" aria-live="polite">
              {data && !query.isError ? (
                <>
                  <span className="tabular font-semibold text-foreground">
                    {formatNumber(data.total)}
                  </span>{" "}
                  {data.total === 1 ? "bil" : "bilar"}
                  {data.totalPages > 1 ? ` · sida ${data.page} av ${data.totalPages}` : null}
                </>
              ) : showSkeleton ? (
                "Hämtar bilar…"
              ) : null}
            </p>
            <div className="flex items-center gap-3">
              {refreshing ? (
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" /> Uppdaterar…
                </span>
              ) : null}
              <ViewToggle view={view} onChange={setView} />
            </div>
          </div>

          {view === "map" ? (
            <MapPanel
              label="Karta över handlare"
              places={map?.places ?? []}
              missing={(mapQuery.data?.missing ?? 0) + (map?.missing ?? 0)}
              loading={mapQuery.isPending}
              unavailable={mapQuery.isError}
              emptyText={
                mapQuery.data && mapQuery.data.total === 0
                  ? "Inga bilar matchar filtren."
                  : "Ingen av bilarna har en känd plats ännu, så kartan har inget att visa. Listan visar alla bilar."
              }
              onShowList={() => setView("list")}
            />
          ) : null}

          {view === "map" ? null : query.isError ? (
            <ErrorState
              error={query.error as ListingsError}
              onRetry={() => query.refetch()}
              onReset={reset}
              retrying={query.isFetching}
            />
          ) : showSkeleton ? (
            <ListingsSkeleton />
          ) : data && data.items.length === 0 ? (
            <EmptyState onReset={reset} hasFilters={hasFilters} />
          ) : data ? (
            <div className="space-y-10">
              <div
                className={`grid gap-5 transition-opacity sm:grid-cols-2 lg:grid-cols-3 ${refreshing ? "opacity-60" : ""}`}
              >
                {data.items.map((car, i) => (
                  <CarCard key={car.id} car={car} index={i} />
                ))}
              </div>
              <Pager
                page={data.page}
                totalPages={data.totalPages}
                onChange={setPage}
                disabled={refreshing}
              />
            </div>
          ) : null}
        </div>
      </main>

      <CompareTray variant="fixed" context="bilar" />

      <footer className="bg-hero">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-sm text-hero-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span className="font-display text-xl text-hero-foreground">Revora</span>
          <span>{data?.notice ?? "Alla bilar och handlare på sidan är fiktiv demodata."}</span>
        </div>
      </footer>
    </div>
  );
}

/** "Lista / Karta": a two-option toggle; the list stays the default view. */
function ViewToggle({ view, onChange }: { view: "list" | "map"; onChange: (v: "list" | "map") => void }) {
  const option = (value: "list" | "map", label: string, icon: React.ReactNode) => (
    <button
      type="button"
      aria-pressed={view === value}
      onClick={() => onChange(value)}
      className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium transition-colors ${
        view === value ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"
      }`}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <div role="group" aria-label="Visa som" className="flex rounded-full border border-border bg-card p-0.5">
      {option("list", "Lista", <List className="size-4" aria-hidden />)}
      {option("map", "Karta", <MapIcon className="size-4" aria-hidden />)}
    </div>
  );
}
