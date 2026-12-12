import { formatWait } from "@/lib/http-errors";
import { useEffect, useState } from "react";
import { SearchX, WifiOff, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ListingsError } from "@/lib/listings";

export function ListingsSkeleton() {
  return (
    <div
      className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3"
      aria-busy="true"
      aria-label="Hämtar bilar"
    >
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="surface-light overflow-hidden rounded-lg border border-border bg-card">
          <div className="space-y-2 bg-secondary px-5 pb-4 pt-5">
            <Skeleton className="h-3 w-16 bg-border" />
            <Skeleton className="h-7 w-32 bg-border" />
          </div>
          <div className="space-y-4 p-5">
            <Skeleton className="h-7 w-36 bg-muted" />
            <div className="grid grid-cols-3 gap-2">
              <Skeleton className="h-12 bg-muted" />
              <Skeleton className="h-12 bg-muted" />
              <Skeleton className="h-12 bg-muted" />
            </div>
            <Skeleton className="h-4 w-2/3 bg-muted" />
            <Skeleton className="h-4 w-1/3 bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}

function StateShell({
  icon,
  title,
  children,
  tone = "default",
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
  tone?: "default" | "error";
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className="mx-auto flex max-w-lg flex-col items-center surface-light rounded-lg border border-dashed border-input bg-card px-6 py-14 text-center shadow-card"
    >
      <div
        className={
          tone === "error"
            ? "mb-4 grid size-12 place-items-center rounded-full bg-destructive/10 text-destructive [&_svg]:size-6"
            : "mb-4 grid size-12 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-6"
        }
      >
        {icon}
      </div>
      <h2 className="font-display text-3xl text-foreground">{title}</h2>
      <div className="mt-2 text-sm text-muted-foreground">{children}</div>
    </div>
  );
}

export function EmptyState({ onReset, hasFilters }: { onReset: () => void; hasFilters: boolean }) {
  return (
    <StateShell icon={<SearchX />} title="Inga bilar hittades">
      <p>
        {hasFilters
          ? "Inga bilar matchar din sökning. Prova att ändra eller rensa filtren."
          : "Det finns inga bilar att visa just nu."}
      </p>
      {hasFilters ? (
        <Button variant="outline" className="mt-5" onClick={onReset}>
          Rensa filter
        </Button>
      ) : null}
    </StateShell>
  );
}

export function ErrorState({
  error,
  onRetry,
  onReset,
  retrying,
}: {
  error: ListingsError | Error;
  onRetry: () => void;
  onReset: () => void;
  retrying: boolean;
}) {
  const kind = "kind" in error ? error.kind : "connection";

  if (kind === "invalid_filters") {
    return (
      <StateShell icon={<TriangleAlert />} title="Sökningen kunde inte utföras" tone="error">
        <p>{error.message} Rensa filtren och försök igen.</p>
        <Button variant="outline" className="mt-5" onClick={onReset}>
          Rensa filter
        </Button>
      </StateShell>
    );
  }

  const retryAfter = "retryAfterSeconds" in error ? error.retryAfterSeconds : undefined;
  const title =
    kind === "connection"
      ? "Ingen anslutning"
      : kind === "timeout"
        ? "Inget svar i tid"
        : kind === "rate_limited"
          ? "För många sökningar"
          : kind === "unavailable"
            ? "Tillfälligt otillgängligt"
            : "Något gick fel";
  const text =
    kind === "connection"
      ? "Vi kunde inte nå bildatabasen. Kontrollera din uppkoppling eller försök igen om en stund."
      : kind === "timeout"
        ? "Bildatabasen svarade inte inom 20 sekunder. Försök igen om en stund."
        : error.message;

  return (
    <StateShell icon={<WifiOff />} title={title} tone="error">
      <p>{text}</p>
      <RetryButton onRetry={onRetry} retrying={retrying} retryAfter={retryAfter} />
    </StateShell>
  );
}

function RetryButton({
  onRetry,
  retrying,
  retryAfter,
}: {
  onRetry: () => void;
  retrying: boolean;
  retryAfter?: number | undefined;
}) {
  const remaining = useCountdown(retryAfter);
  return (
    <Button className="mt-5" onClick={onRetry} disabled={retrying || remaining > 0}>
      {retrying ? "Försöker igen…" : remaining > 0 ? `Försök igen om ${formatWait(remaining)}` : "Försök igen"}
    </Button>
  );
}

/** Counts down from `seconds` to 0, once per second. */
export function useCountdown(seconds: number | undefined): number {
  const [remaining, setRemaining] = useState(seconds ?? 0);
  useEffect(() => {
    setRemaining(seconds ?? 0);
    if (!seconds) return;
    const started = Date.now();
    const id = setInterval(() => {
      const left = Math.max(0, seconds - Math.floor((Date.now() - started) / 1000));
      setRemaining(left);
      if (left === 0) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [seconds]);
  return remaining;
}
