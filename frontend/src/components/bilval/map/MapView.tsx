import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";

import type { MapPlace } from "@/lib/map-data";

import { pinHtml, pinTitle, placesSignature, TILE_ATTRIBUTION, TILE_URL } from "./pins";

/**
 * The Leaflet map itself. Loaded lazily by MapPanel, so Leaflet and the tile server are
 * only touched when a visitor opens a map. No geolocation is ever requested.
 *
 * Tiles: OpenStreetMap's standard tile server, under the OSMF tile usage policy
 * (https://operations.osmfoundation.org/policies/tiles/): visible attribution, the browser's
 * normal Referer, no prefetching or offline use, best-effort availability without an SLA.
 * Fine for local testing; heavy or commercial traffic needs another provider.
 */
export default function MapView({
  places,
  selectedKey,
  onSelect,
  onTileFailure,
}: {
  places: MapPlace[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  onTileFailure: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;
  const tileFailure = useRef(onTileFailure);
  tileFailure.current = onTileFailure;

  // One map per mount; removed on unmount.
  useEffect(() => {
    if (!container.current) return;
    const m = L.map(container.current, {
      scrollWheelZoom: false,
      keyboard: true,
      attributionControl: true,
    });
    let loaded = 0;
    let failed = 0;
    L.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxZoom: 19 })
      .on("tileload", () => (loaded += 1))
      .on("tileerror", () => {
        failed += 1;
        if (failed >= 4 && loaded === 0) tileFailure.current();
      })
      .addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      layer.current = null;
    };
  }, []);

  // Markers follow the places exactly (filters or shortlist); the view fits them.
  const signature = placesSignature(places);
  useEffect(() => {
    const m = map.current;
    const group = layer.current;
    if (!m || !group) return;
    group.clearLayers();
    for (const place of places) {
      if (place.approximate) {
        L.circle([place.lat, place.lon], {
          radius: 2500,
          // SVG attributes cannot read CSS variables: this is --forest (#246348).
          color: "#246348",
          weight: 1.5,
          dashArray: "6 6",
          fillOpacity: 0.06,
          interactive: false,
        }).addTo(group);
      }
      const title = pinTitle(place);
      L.marker([place.lat, place.lon], {
        icon: L.divIcon({
          className: "bilval-pin",
          html: pinHtml(place, place.key === selectedKey),
          iconSize: [36, 36],
          iconAnchor: [18, 18],
        }),
        title,
        alt: title,
        keyboard: true,
        riseOnHover: true,
      })
        .on("click", () => select.current(place.key))
        .addTo(group);
    }
    if (places.length === 1)
      m.setView([places[0]!.lat, places[0]!.lon], places[0]!.approximate ? 11 : 13);
    else if (places.length > 1)
      m.fitBounds(L.latLngBounds(places.map((p) => [p.lat, p.lon] as [number, number])), {
        padding: [40, 40],
        maxZoom: 13,
      });
    // signature captures the places and the cars at each; selectedKey restyles the chosen pin.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, selectedKey]);

  return <div ref={container} className="size-full" data-testid="leaflet-map" />;
}
