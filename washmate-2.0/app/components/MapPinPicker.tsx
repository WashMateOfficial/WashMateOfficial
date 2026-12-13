"use client";

/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useRef, useState } from "react";

type Position = { lat: number; lon: number };
type Props = {
  address: string;
  initialPosition?: Position | null;
  onPinChange: (position: Position, formattedAddress?: string) => void;
};

declare global {
  interface Window { L?: any; }
}

let leafletPromise: Promise<any> | null = null;
function loadLeaflet() {
  if (typeof window === "undefined") return Promise.reject(new Error("Map is only available in the browser."));
  if (window.L) return Promise.resolve(window.L);
  if (!leafletPromise) {
    leafletPromise = new Promise((resolve, reject) => {
      if (!document.querySelector('link[data-washmate-leaflet]')) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
        link.dataset.washmateLeaflet = "true";
        document.head.appendChild(link);
      }
      const existing = document.querySelector<HTMLScriptElement>('script[data-washmate-leaflet]');
      if (existing) {
        existing.addEventListener("load", () => resolve(window.L));
        existing.addEventListener("error", () => reject(new Error("Map library could not load.")));
        return;
      }
      const script = document.createElement("script");
      script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
      script.async = true;
      script.dataset.washmateLeaflet = "true";
      script.onload = () => window.L ? resolve(window.L) : reject(new Error("Map library did not initialize."));
      script.onerror = () => reject(new Error("Map library could not load."));
      document.body.appendChild(script);
    });
  }
  return leafletPromise;
}

export default function MapPinPicker({ address, initialPosition, onPinChange }: Props) {
  const mapElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const onChangeRef = useRef(onPinChange);
  const lastAddressRef = useRef("");
  const initialAddressRef = useRef(address);
  const initialPositionRef = useRef(initialPosition);
  const [status, setStatus] = useState("Finding this address on the map…");
  const [ready, setReady] = useState(false);

  useEffect(() => { onChangeRef.current = onPinChange; }, [onPinChange]);

  useEffect(() => {
    let cancelled = false;
    let map: any;
    async function initialize() {
      try {
        const L = await loadLeaflet();
        if (cancelled || !mapElement.current || mapRef.current) return;
        const fallback: Position = { lat: 39.0997, lon: -94.5786 };
        const firstPosition = initialPositionRef.current;
        const firstAddress = initialAddressRef.current;
        const start = firstPosition ?? fallback;
        map = L.map(mapElement.current, { scrollWheelZoom: false }).setView([start.lat, start.lon], firstPosition ? 17 : 11);
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(map);
        const marker = L.marker([start.lat, start.lon], { draggable: true }).addTo(map);
        mapRef.current = map;
        markerRef.current = marker;
        if (firstPosition) lastAddressRef.current = firstAddress.trim();
        const update = async (lat: number, lon: number) => {
          marker.setLatLng([lat, lon]);
          onChangeRef.current({ lat, lon });
          setStatus("Pin position selected. Checking the nearest address…");
          try {
            const params = new URLSearchParams({ lat: String(lat), lon: String(lon), lang: "en" });
            const response = await fetch(`https://photon.komoot.io/reverse?${params.toString()}`);
            if (response.ok) {
              const data = await response.json();
              const p = data.features?.[0]?.properties;
              if (p) {
                const line = [p.housenumber, p.street].filter(Boolean).join(" ");
                const formatted = [line || p.name, p.city || p.district || p.locality, p.state, p.postcode].filter(Boolean).join(", ");
                onChangeRef.current({ lat, lon }, formatted);
                setStatus(formatted ? `Pin set near: ${formatted}. Please confirm the address fields.` : "Pin location selected. Please confirm the address fields.");
                return;
              }
            }
          } catch {}
          setStatus("Pin location selected. Please confirm the address fields.");
        };
        marker.on("dragend", () => {
          const point = marker.getLatLng();
          void update(point.lat, point.lng);
        });
        map.on("click", (event: any) => void update(event.latlng.lat, event.latlng.lng));
        setReady(true);
        if (firstPosition) {
          setStatus("Drag the pin or tap the map to adjust the pickup location.");
        } else {
          setStatus(firstAddress.trim() ? "Finding this pickup address…" : "Move the map and tap to choose your pickup location.");
        }
        window.setTimeout(() => map.invalidateSize(), 100);
      } catch {
        if (!cancelled) setStatus("The map couldn't load right now. You can continue using the typed address.");
      }
    }
    void initialize();
    return () => {
      cancelled = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        markerRef.current = null;
      }
    };
  }, []);

  // Re-geocode when the customer edits the address after the map has mounted.
  useEffect(() => {
    const nextAddress = address.trim();
    if (!ready || !mapRef.current || !nextAddress || nextAddress === lastAddressRef.current) return;
    lastAddressRef.current = nextAddress;
    let cancelled = false;
    const debounce = window.setTimeout(() => {
      const geocode = async () => {
        setStatus("Updating the map for the new pickup address…");
        try {
          const params = new URLSearchParams({ q: nextAddress, countrycode: "us", limit: "1", lang: "en" });
          const response = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, { cache: "no-store" });
          const data = response.ok ? await response.json() : null;
          const coords = data?.features?.[0]?.geometry?.coordinates;
          if (cancelled) return;
          if (!coords || !mapRef.current || !markerRef.current) {
            setStatus("We couldn't locate the updated address automatically. Please adjust the pin manually.");
            return;
          }
          const position = { lat: coords[1], lon: coords[0] };
          mapRef.current.setView([position.lat, position.lon], 17);
          markerRef.current.setLatLng([position.lat, position.lon]);
          onChangeRef.current(position);
          setStatus("Map updated for the new address. Please confirm the pickup pin.");
        } catch {
          if (!cancelled) setStatus("We couldn't update the map automatically. You can still adjust the pin manually.");
        }
      };
      void geocode();
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(debounce);
    };
  }, [address, ready]);

  const initialLatitude = initialPosition?.lat ?? null;
  const initialLongitude = initialPosition?.lon ?? null;
  useEffect(() => {
    if (!mapRef.current || initialLatitude === null || initialLongitude === null) return;
    mapRef.current.setView([initialLatitude, initialLongitude], 17);
    markerRef.current?.setLatLng([initialLatitude, initialLongitude]);
  }, [initialLatitude, initialLongitude]);

  return (
    <section style={{ marginTop: 18, padding: 14, border: "1px solid #dce5dc", borderRadius: 14, background: "#fbfcf8" }}>
      <strong style={{ display: "block", color: "#243b30", marginBottom: 6 }}>Fine-tune your pickup pin</strong>
      <p style={{ color: "#69756d", fontSize: 13, margin: "0 0 10px" }}>Drag the pin to your exact driveway, building entrance, or pickup spot. You can also tap the map to move it.</p>
      <div ref={mapElement} role="application" aria-label="Interactive pickup location map" style={{ width: "100%", height: 260, borderRadius: 10, background: "#e8eee8", overflow: "hidden" }} />
      <p aria-live="polite" style={{ fontSize: 12, color: "#53675a", margin: "9px 0 0" }}>{ready ? status : status}</p>
      <small style={{ color: "#7b867e" }}>Map data © OpenStreetMap contributors. The pin is a customer-provided location, not an address verification.</small>
    </section>
  );
}
