"use client";

import { useState } from "react";

const VARIANTS = ["Optical Mist", "Luminous Glass", "Iridescent Light"] as const;

export function HeroArtwork() {
  const [variant, setVariant] = useState(1);
  return (
    <>
      <div className="si-hero-artwork" data-variant={variant} aria-hidden="true">
        <div className="si-hero-artworkBase" />
        <div className="si-hero-artworkReflections" />
      </div>
      {process.env.NODE_ENV === "development" && (
        <fieldset className="si-hero-variants">
          <legend>Hero artwork · dev preview</legend>
          {VARIANTS.map((label, index) => (
            <label key={label}>
              <input type="radio" name="hero-artwork" checked={variant === index} onChange={() => setVariant(index)} />
              {String.fromCharCode(65 + index)}. {label}
            </label>
          ))}
        </fieldset>
      )}
    </>
  );
}
