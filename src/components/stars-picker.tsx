"use client";

import { useState } from "react";
import { MAX_STARS } from "@/lib/reviews";

const WORDS = ["", "Poor", "Not great", "Good", "Great", "Amazing"];
const STAR = "M10 1.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L10 14.85 4.75 17.6l1-5.8L1.5 7.7l5.9-.9L10 1.5z";

/**
 * Choose 1 to 5 stars. Real radio buttons underneath, so it works with the keyboard and a screen reader, and the
 * form sends `name` with the number chosen (nothing when none is).
 */
export function StarPicker({ name, label, defaultValue = 0 }: { name: string; label: string; defaultValue?: number }) {
  const [value, setValue] = useState(defaultValue);
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return (
    <fieldset className="mt-2">
      <legend className="sr-only">{label}</legend>
      <div className="flex items-center gap-1" onMouseLeave={() => setHover(0)}>
        {Array.from({ length: MAX_STARS }, (_, i) => i + 1).map((n) => (
          <label key={n} className="cursor-pointer p-0.5" onMouseEnter={() => setHover(n)}>
            <input
              type="radio"
              name={name}
              value={n}
              checked={value === n}
              onChange={() => setValue(n)}
              className="peer sr-only"
              aria-label={`${n} star${n === 1 ? "" : "s"}: ${WORDS[n]}`}
            />
            <svg
              viewBox="0 0 20 20"
              aria-hidden="true"
              className={`h-9 w-9 rounded transition-transform peer-focus-visible:ring-2 peer-focus-visible:ring-ink-900 ${n <= shown ? "fill-amber-400" : "fill-ink-200"} ${hover === n ? "scale-110" : ""}`}
            >
              <path d={STAR} />
            </svg>
          </label>
        ))}
        <span className="ml-2 text-sm text-ink-600" aria-live="polite">
          {WORDS[shown]}
        </span>
      </div>
    </fieldset>
  );
}
