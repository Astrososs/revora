import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MAX_MIL_OPTIONS, MAX_PRICE_OPTIONS } from "@/lib/listing-search";
import {
  FUEL_LABELS,
  FUEL_VALUES,
  TRANSMISSION_LABELS,
  TRANSMISSION_VALUES,
  formatNumber,
  formatPriceSek,
  type ListingFilters,
} from "@/lib/listings";

const ALL = "alla";

type Patch = Partial<Omit<ListingFilters, "page">>;

export function Filters({
  filters,
  onChange,
  onReset,
}: {
  filters: ListingFilters;
  onChange: (patch: Patch) => void;
  onReset: () => void;
}) {
  const [q, setQ] = useState(filters.q ?? "");
  useEffect(() => setQ(filters.q ?? ""), [filters.q]);

  const hasFilters = Boolean(
    filters.q || filters.fuel || filters.transmission || filters.max_price || filters.max_mil,
  );

  return (
    <div className="surface-light rounded-lg border border-border bg-card p-4 shadow-card sm:p-5">
      <form
        role="search"
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onChange({ q: q.trim() || undefined });
        }}
      >
        <label htmlFor="sok" className="sr-only">
          Sök märke, modell eller ort
        </label>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="sok"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Sök märke, modell eller ort – t.ex. Volvo V60"
            className="h-11 bg-background pl-9 text-base"
            maxLength={100}
          />
        </div>
        <Button type="submit" className="h-11 px-6">
          Sök
        </Button>
      </form>

      <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
        <FilterSelect
          label="Bränsle"
          value={filters.fuel}
          options={FUEL_VALUES.map((v) => ({ value: v, label: FUEL_LABELS[v] }))}
          onChange={(v) => onChange({ fuel: v as ListingFilters["fuel"] })}
        />
        <FilterSelect
          label="Växellåda"
          value={filters.transmission}
          options={TRANSMISSION_VALUES.map((v) => ({ value: v, label: TRANSMISSION_LABELS[v] }))}
          onChange={(v) => onChange({ transmission: v as ListingFilters["transmission"] })}
        />
        <FilterSelect
          label="Maxpris"
          value={filters.max_price ? String(filters.max_price) : undefined}
          options={withCurrent(MAX_PRICE_OPTIONS, filters.max_price).map((v) => ({
            value: String(v),
            label: `Högst ${formatPriceSek(v)}`,
          }))}
          onChange={(v) => onChange({ max_price: v ? Number(v) : undefined })}
        />
        <FilterSelect
          label="Max miltal"
          value={filters.max_mil ? String(filters.max_mil) : undefined}
          options={withCurrent(MAX_MIL_OPTIONS, filters.max_mil).map((v) => ({
            value: String(v),
            label: `Högst ${formatNumber(v)} mil`,
          }))}
          onChange={(v) => onChange({ max_mil: v ? Number(v) : undefined })}
        />
        {hasFilters ? (
          <Button
            variant="ghost"
            className="col-span-2 h-10 text-muted-foreground lg:col-span-1"
            onClick={onReset}
          >
            <X /> Rensa
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function withCurrent(options: number[], current?: number) {
  return current && !options.includes(current)
    ? [...options, current].sort((a, b) => a - b)
    : options;
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string | undefined;
  options: { value: string; label: string }[];
  onChange: (value: string | undefined) => void;
}) {
  return (
    <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? undefined : v)}>
      <SelectTrigger aria-label={label} className="h-10 bg-background">
        <span className="mr-1 text-muted-foreground">{label}:</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>Alla</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
