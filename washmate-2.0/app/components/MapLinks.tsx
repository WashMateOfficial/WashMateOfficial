"use client";

import { ChangeEvent } from "react";

type MapLinksProps = {
  address: string;
  onAddressChange?: (value: string) => void;
  label?: string;
  placeholder?: string;
  helper?: string;
};

export default function MapLinks({
  address,
  onAddressChange,
  label = "PICKUP DESTINATION",
  placeholder = "Enter the complete pickup address",
  helper = "Open this destination in your preferred navigation app.",
}: MapLinksProps) {
  const cleanAddress = address.trim();
  const encoded = encodeURIComponent(cleanAddress);
  const googleUrl = cleanAddress ? `https://www.google.com/maps/dir/?api=1&destination=${encoded}` : "";
  const appleUrl = cleanAddress ? `https://maps.apple.com/?daddr=${encoded}` : "";

  return (
    <section className="map-destination" aria-label="Map directions">
      {onAddressChange && (
        <label className="form-field">
          <span>{label}</span>
          <input
            value={address}
            onChange={(event: ChangeEvent<HTMLInputElement>) => onAddressChange(event.target.value)}
            placeholder={placeholder}
            autoComplete="street-address"
          />
        </label>
      )}
      {cleanAddress && <p className="map-address"><strong>Destination:</strong> {cleanAddress}</p>}
      <p>{helper}</p>
      <div className="map-link-row">
        {cleanAddress ? (
          <>
            <a className="map-link map-link-google" href={googleUrl} target="_blank" rel="noopener noreferrer">Google Maps <span>↗</span></a>
            <a className="map-link map-link-apple" href={appleUrl} target="_blank" rel="noopener noreferrer">Apple Maps <span>↗</span></a>
          </>
        ) : (
          <span className="map-link-disabled">Enter a complete address to open directions.</span>
        )}
      </div>
    </section>
  );
}
