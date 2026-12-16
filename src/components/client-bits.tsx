"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export function PrintButton({ label, quiet = false }: { label?: string; quiet?: boolean } = {}) {
  return (
    <button type="button" className={`btn ${quiet || label ? "" : "btn-primary"} no-print`} onClick={() => window.print()}>
      {label ?? "Print or save as PDF"}
    </button>
  );
}

/** Re-fetches server data on an interval so live boards stay current. */
export function AutoRefresh({ seconds = 30 }: { seconds?: number }) {
  const router = useRouter();
  const [last, setLast] = useState<Date | null>(null);
  useEffect(() => {
    setLast(new Date());
    const id = setInterval(() => {
      router.refresh();
      setLast(new Date());
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return (
    <span className="text-xs text-slate-500">
      Live, refreshes every {seconds}s{last ? ` · last ${last.toLocaleTimeString("en-GB")}` : ""}
    </span>
  );
}

/**
 * Scrolls the element with this id into view once, when shown. For a message far down a phone screen after a
 * redirect: a server action's redirect drops the #fragment, so the browser doesn't scroll there by itself.
 */
export function ScrollIntoViewOnLoad({ id }: { id: string }) {
  useEffect(() => {
    document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [id]);
  return null;
}

/** Fills the latitude / longitude inputs with the device's current position. */
export function UseMyLocation() {
  const [msg, setMsg] = useState("");
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          if (!navigator.geolocation) return setMsg("This device cannot share its location.");
          setMsg("Finding you…");
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              const lat = document.querySelector<HTMLInputElement>('input[name="latitude"]');
              const lng = document.querySelector<HTMLInputElement>('input[name="longitude"]');
              if (lat) lat.value = pos.coords.latitude.toFixed(6);
              if (lng) lng.value = pos.coords.longitude.toFixed(6);
              setMsg(`Set to your location (accurate to about ${Math.round(pos.coords.accuracy)} m).`);
            },
            (err) => setMsg(err.message || "Could not get your location."),
            { enableHighAccuracy: true, timeout: 15000 },
          );
        }}
      >
        Use my current location
      </button>
      {msg && <span className="text-xs text-slate-500">{msg}</span>}
    </div>
  );
}

export function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <input readOnly className="input font-mono text-xs" value={value} onFocus={(e) => e.currentTarget.select()} />
      <button
        type="button"
        className="btn btn-sm"
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** A few lines of code to copy, e.g. the enquiry form's embed code. */
export function CopyBlock({ value, label = "Copy code" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2">
      <textarea
        readOnly
        value={value}
        rows={value.split("\n").length}
        spellCheck={false}
        onFocus={(e) => e.currentTarget.select()}
        className="input resize-none font-mono text-xs leading-relaxed whitespace-pre"
      />
      <button
        type="button"
        className="btn btn-sm"
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : label}
      </button>
    </div>
  );
}

/** A checkbox that ticks or unticks every checkbox with the given name in the same form. */
export function SelectAll({ name }: { name: string }) {
  return (
    <input
      type="checkbox"
      aria-label="Select all"
      className="h-5 w-5 accent-ink-950"
      onChange={(e) => {
        const form = e.currentTarget.form;
        form?.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"]`).forEach((c) => (c.checked = e.currentTarget.checked));
        // Ticking boxes from code fires no change event of their own: tell the selection bar.
        form?.dispatchEvent(new Event("change", { bubbles: true }));
      }}
    />
  );
}

/**
 * Once any row is ticked, a bar fixed to the bottom of the screen: how many are selected, what can be done with them
 * (the buttons given, which act on the ticked rows of the same form) and Clear. So the actions are always in reach,
 * however far down the list you've scrolled, on a phone too. Put it inside the form.
 */
export function SelectionBar({
  name,
  children,
  noun = "booking",
  plural = `${noun}s`,
}: {
  name: string;
  children: React.ReactNode;
  noun?: string;
  plural?: string;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) return;
    const count = () => setN(form.querySelectorAll(`input[type=checkbox][name="${name}"]:checked`).length);
    count();
    form.addEventListener("change", count);
    return () => form.removeEventListener("change", count);
  }, [name]);
  const clear = () => {
    const form = anchor.current?.closest("form");
    form?.querySelectorAll<HTMLInputElement>("input[type=checkbox]").forEach((c) => (c.checked = false));
    setN(0);
  };
  return (
    <>
      <span ref={anchor} hidden />
      {/* Room below the list, so the bar never covers its last rows. */}
      {n > 0 && <div className="h-28" aria-hidden />}
      {n > 0 && (
        <div
          className="fixed inset-x-0 bottom-0 z-40 border-t border-ink-200 bg-white/95 px-4 py-3 shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.25)] backdrop-blur"
          data-testid="selection-bar"
        >
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2">
            <span className="mr-auto text-sm font-semibold" aria-live="polite">
              {n} {n === 1 ? noun : plural} selected
            </span>
            {children}
            <button type="button" className="btn btn-sm" onClick={clear}>
              Clear
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * A button that acts on the ticked rows of a list (archive, restore, delete). Asks first, says how
 * many, and does nothing if none are ticked.
 */
export function SelectedAction({
  name,
  action,
  label,
  confirm,
  danger = false,
  things = "bookings",
  className,
}: {
  name: string;
  action: (form: FormData) => Promise<void>;
  label: string;
  /** The question to ask, with {n} for how many and {s} for the plural "s". */
  confirm: string;
  danger?: boolean;
  /** What's ticked, for "Tick the … first." */
  things?: string;
  className?: string;
}) {
  return (
    <button
      // React sets the method (POST) itself for a server action; naming it too is an error in dev.
      formAction={action}
      className={className ?? `btn btn-sm ${danger ? "btn-danger" : ""}`}
      onClick={(e) => {
        const n = e.currentTarget.form?.querySelectorAll(`input[type=checkbox][name="${name}"]:checked`).length ?? 0;
        if (!n) {
          e.preventDefault();
          window.alert(`Tick the ${things} first.`);
          return;
        }
        if (!window.confirm(confirm.replace("{n}", String(n)).replace("{s}", n === 1 ? "" : "s"))) e.preventDefault();
      }}
    >
      {label}
    </button>
  );
}
