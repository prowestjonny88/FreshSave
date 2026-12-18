import { tr } from "../locale.ts";
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

type Point = [number, number];
type Place = { formatted: string; lat: number; lon: number };
export default function PickupMap({
  apiKey,
  point,
  select,
}: {
  apiKey: string;
  point?: Point;
  select: (point: Point, address?: string) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[]>([]);
  const [message, setMessage] = useState("");
  const change = useRef(select);
  change.current = select;
  useEffect(() => {
    if (!el.current) return;
    const m = L.map(el.current, { scrollWheelZoom: false }).setView(
      point || [3.13, 101.671],
      point ? 16 : 12,
    );
    map.current = m;
    L.tileLayer(
      "https://maps.geoapify.com/v1/tile/osm-bright/{z}/{x}/{y}.png?apiKey=" +
        encodeURIComponent(apiKey),
      {
        attribution:
          '<a href="https://www.geoapify.com/">Geoapify</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        // Send the browser origin for Geoapify key restrictions on tile requests.
        crossOrigin: "anonymous",
        maxZoom: 19,
      },
    )
      .on("tileerror", () => setMessage(tr("Map unavailable. Try again.")))
      .addTo(m);
    m.on("click", (e) => change.current([e.latlng.lat, e.latlng.lng]));
    return () => {
      m.remove();
      map.current = null;
    };
  }, [apiKey]);
  useEffect(() => {
    const m = map.current;
    if (!m || !point) return;
    // A quick confirmation can unmount the map before an animated zoom finishes.
    m.setView(point, Math.max(m.getZoom(), 16), { animate: false });
    const pin = L.marker(point, {
      draggable: true,
      icon: L.divIcon({ className: "pickup-marker", iconSize: [24, 24], iconAnchor: [12, 24] }),
    }).addTo(m);
    pin.on("dragend", () => {
      const p = pin.getLatLng();
      change.current([p.lat, p.lng]);
    });
    return () => {
      pin.remove();
    };
  }, [point]);
  useEffect(() => {
    setPlaces([]);
    setMessage("");
    if (query.trim().length < 3) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const args = new URLSearchParams({
          text: query,
          filter: "countrycode:my",
          format: "json",
          limit: "5",
          apiKey,
        });
        const res = await fetch("https://api.geoapify.com/v1/geocode/search?" + args, {
          signal: controller.signal,
        });
        if (!res.ok) throw Error();
        const result = await res.json();
        if (!controller.signal.aborted) {
          setPlaces(result.results);
          if (!result.results.length) setMessage(tr("No places found."));
        }
      } catch {
        if (!controller.signal.aborted) setMessage(tr("Search unavailable. Tap the map."));
      }
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, apiKey]);
  return (
    <div className="flex flex-col gap-2">
      <label>
        {tr("Find a place")}
        <input
          type="search"
          autoComplete="off"
          value={query}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      {places.map((place) => (
        <button
          type="button"
          className="btn sec"
          key={place.formatted}
          onClick={() => {
            select([place.lat, place.lon], place.formatted);
            setQuery("");
          }}
        >
          {place.formatted}
        </button>
      ))}
      {message && <p role="status">{message}</p>}
      <div ref={el} className="h-64 isolate rounded-lg" aria-label={tr("Pickup map")} />
      <button
        className="btn sec"
        type="button"
        onClick={() => {
          const p = map.current?.getCenter();
          if (p) select([p.lat, p.lng]);
        }}
      >
        {tr("Use map centre")}
      </button>
    </div>
  );
}
