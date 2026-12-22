"use client";

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

type Suggestion = { placeId: string; description: string };
type SelectedAddress = {
  placeId: string;
  address: string;
  unit?: string;
  city: string;
  state: string;
  zip: string;
  latitude: number | null;
  longitude: number | null;
};

type Props = {
  addressName?: string;
  cityName?: string;
  stateName?: string;
  zipName?: string;
  placeIdName?: string;
  latitudeName?: string;
  longitudeName?: string;
  initialAddress?: string;
  initialCity?: string;
  initialState?: string;
  initialZip?: string;
  zipId?: string;
  required?: boolean;
  label?: string;
};

export default function AddressAutocomplete({
  addressName = "address",
  cityName = "city",
  stateName = "state",
  zipName = "zip",
  placeIdName = "placeId",
  latitudeName = "latitude",
  longitudeName = "longitude",
  initialAddress = "",
  initialCity = "",
  initialState = "",
  initialZip = "",
  zipId,
  required = true,
  label = "STREET ADDRESS *",
}: Props) {
  const [query, setQuery] = useState(initialAddress);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [selected, setSelected] = useState<SelectedAddress | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [city, setCity] = useState(initialCity);
  const [state, setState] = useState(initialState);
  const [zip, setZip] = useState(initialZip);
  const inputRef = useRef<HTMLInputElement>(null);
  const sessionTokenRef = useRef("");

  useEffect(() => {
    if (initialZip && !selected) setZip(initialZip);
  }, [initialZip, selected]);

  function getSessionToken() {
    if (!sessionTokenRef.current) sessionTokenRef.current = crypto.randomUUID();
    return sessionTokenRef.current;
  }

  useEffect(() => {
    const value = query.trim();
    if (selected || value.length < 3) {
      setSuggestions([]);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setMessage("");
      try {
        const response = await fetch("/api/places/autocomplete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ input: value, sessionToken: getSessionToken() }),
          signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Address suggestions are unavailable.");
        setSuggestions(Array.isArray(result.suggestions) ? result.suggestions : []);
        setActiveIndex(-1);
        if (!result.suggestions?.length) setMessage("No matching addresses yet. Add more of the street address.");
      } catch (error) {
        if (!controller.signal.aborted) {
          setSuggestions([]);
          setMessage(error instanceof Error ? error.message : "Address suggestions are unavailable.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, selected]);

  async function chooseSuggestion(suggestion: Suggestion) {
    setDetailsLoading(true);
    setMessage("");
    try {
      const params = new URLSearchParams({ placeId: suggestion.placeId, sessionToken: getSessionToken() });
      const response = await fetch(`/api/places/details?${params.toString()}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "We could not load that address.");
      const next: SelectedAddress = {
        placeId: result.placeId,
        address: result.address,
        unit: result.unit || "",
        city: result.city,
        state: result.state,
        zip: result.zip,
        latitude: result.latitude,
        longitude: result.longitude,
      };
      setSelected(next);
      setQuery(next.address);
      setCity(next.city);
      setState(next.state);
      setZip(next.zip);
      setSuggestions([]);
      setMessage("Address selected. Add an apartment or unit number separately if needed.");
      if (inputRef.current) inputRef.current.setCustomValidity("");
      sessionTokenRef.current = "";
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "We could not load that address.");
    } finally {
      setDetailsLoading(false);
    }
  }

  function updateQuery(value: string) {
    setQuery(value);
    setSelected(null);
    setCity("");
    setState("");
    setZip("");
    setMessage("");
    if (inputRef.current) inputRef.current.setCustomValidity(value.trim() ? "Please choose an address from the suggestions." : "");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!suggestions.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => (current + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => current <= 0 ? suggestions.length - 1 : current - 1);
    } else if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      void chooseSuggestion(suggestions[activeIndex]);
    } else if (event.key === "Escape") {
      setSuggestions([]);
    }
  }

  return (
    <div className="wm-address-autocomplete">
      <label className="form-field">
        <span>{label}</span>
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => updateQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => window.setTimeout(() => setSuggestions([]), 150)}
          onFocus={() => { if (!selected && query.trim().length >= 3) setMessage(""); }}
          autoComplete="off"
          placeholder="Start typing your street address"
          required={required}
          aria-autocomplete="list"
          aria-expanded={suggestions.length > 0}
          aria-controls="wm-address-suggestions"
          aria-describedby="wm-address-status"
        />
      </label>
      {(loading || detailsLoading) && <p className="wm-address-status" role="status">{detailsLoading ? "Loading selected address…" : "Finding addresses…"}</p>}
      {suggestions.length > 0 && (
        <ul className="wm-address-suggestions" id="wm-address-suggestions" role="listbox" aria-label="Address suggestions">
          {suggestions.map((suggestion, index) => (
            <li key={suggestion.placeId} role="option" aria-selected={activeIndex === index}>
              <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => void chooseSuggestion(suggestion)} className={activeIndex === index ? "wm-address-option wm-address-option-active" : "wm-address-option"}>
                <span aria-hidden="true">⌖</span><span>{suggestion.description}</span>
              </button>
            </li>
          ))}
          <li className="wm-address-attribution"><span className="wm-google-wordmark">Powered by <img src="https://www.gstatic.com/images/branding/googlelogo/svg/googlelogo_clr_74x24px.svg" alt="Google" width="48" height="16" /></span></li>
        </ul>
      )}
      {message && <p className="wm-address-status" id="wm-address-status" role="status">{message}</p>}
      {selected && <p className="wm-address-selected-summary">Selected location: {city}, {state} {zip}</p>}
      {!message && !suggestions.length && <span id="wm-address-status" className="wm-address-status-sr">Address suggestions are provided by Google.</span>}
      <input type="hidden" name={cityName} value={city} />
      <input type="hidden" name={stateName} value={state} />
      <input type="hidden" name={zipName} id={zipId} value={zip} />
      <input type="hidden" name={placeIdName} value={selected?.placeId ?? ""} />
      <input type="hidden" name={latitudeName} value={selected?.latitude ?? ""} />
      <input type="hidden" name={longitudeName} value={selected?.longitude ?? ""} />
      <input type="hidden" name="address_source" value={selected ? "google_places" : ""} />
      <input type="hidden" name="address_selection_status" value={selected ? "selected" : ""} />
      <input type="hidden" name={addressName} value={selected?.address ?? ""} />
    </div>
  );
}
