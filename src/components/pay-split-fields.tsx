"use client";

import { useEffect, useRef, useState } from "react";

// The fields of a pay split form (src/components/pay-split-card.tsx): a choice of how it's paid, and with "split", a
// percentage for each person and the total so far, which has to come to 100%. The server checks it again on save.

type Person = { id: string; name: string; note?: string };

/** "33.33" as hundredths of a percent, or null when it isn't a number. Blank is 0. */
function bpOf(v: string) {
  const s = v.trim().replace(/%$/, "");
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export function PaySplitFields({
  people,
  defaults,
  modes,
  defaultMode,
  splitMode = "split",
}: {
  people: Person[];
  /** Each person's percentage to start with, by id ("" for none). */
  defaults: Record<string, string>;
  modes: { value: string; label: string }[];
  defaultMode: string;
  splitMode?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState(defaultMode);
  const [total, setTotal] = useState<number | null>(null);

  // Read from the form itself, so it's right after a save resets the form to what was saved.
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const read = () => {
      const picked = form.querySelector<HTMLInputElement>('input[name="mode"]:checked');
      if (picked) setMode(picked.value);
      let sum: number | null = 0;
      for (const input of form.querySelectorAll<HTMLInputElement>('input[name^="pct_"]')) {
        const bp = bpOf(input.value);
        sum = sum === null || bp === null ? null : sum + bp;
      }
      setTotal(sum);
    };
    const later = () => setTimeout(read, 0);
    read();
    form.addEventListener("input", read);
    form.addEventListener("change", read);
    form.addEventListener("reset", later);
    return () => {
      form.removeEventListener("input", read);
      form.removeEventListener("change", read);
      form.removeEventListener("reset", later);
    };
  }, []);

  const right = total === 10_000;
  return (
    <div ref={ref} className="space-y-3">
      <fieldset className="space-y-1.5">
        <legend className="sr-only">How it&apos;s paid</legend>
        {modes.map((m) => (
          <label key={m.value} className="flex items-center gap-2 text-sm">
            <input type="radio" name="mode" value={m.value} defaultChecked={m.value === defaultMode} className="accent-ink-950" />
            {m.label}
          </label>
        ))}
      </fieldset>
      <div className={mode === splitMode ? "space-y-2" : "hidden"} data-testid="split-fields">
        {people.map((p) => (
          <label key={p.id} className="flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0">
              <span className="font-medium">{p.name}</span>
              {p.note && <span className="block text-xs text-ink-500">{p.note}</span>}
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <input
                name={`pct_${p.id}`}
                defaultValue={defaults[p.id] ?? ""}
                inputMode="decimal"
                aria-label={`${p.name}'s share (%)`}
                className="input w-20 text-right tabular-nums"
                placeholder="0"
              />
              <span className="text-ink-500">%</span>
            </span>
          </label>
        ))}
        <p className={`text-right text-sm font-medium ${right ? "text-emerald-700" : "text-amber-700"}`} data-testid="split-total" aria-live="polite">
          {total === null
            ? "Use numbers like 25 or 33.33"
            : right
              ? "Total 100%"
              : `Total ${(total / 100).toFixed(2).replace(/\.?0+$/, "")}%: needs to be 100%`}
        </p>
      </div>
    </div>
  );
}
