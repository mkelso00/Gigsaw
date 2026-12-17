import Link from "next/link";
import type { SetupProgress } from "@/lib/setup-guide";

/** A thin bar, filled to how far through setup the business is. */
export function SetupBar({ progress, dark = false }: { progress: SetupProgress; dark?: boolean }) {
  const pct = progress.total ? Math.round((progress.finished / progress.total) * 100) : 0;
  return (
    <div
      className={`h-2 overflow-hidden rounded-full ${dark ? "bg-white/10" : "bg-ink-100"}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={progress.total}
      aria-valuenow={progress.finished}
      aria-label={`${progress.finished} of ${progress.total} setup steps done`}
    >
      <div className="h-full rounded-full bg-volt-400 transition-[width]" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** On the dashboard until the business has finished (or put away) its Getting started list. */
export function SetupBanner({ progress }: { progress: SetupProgress }) {
  return (
    <Link
      href="/getting-started"
      className="group mb-8 block rounded-[var(--radius-card)] bg-ink-950 px-5 py-4 text-white transition hover:bg-ink-900"
      data-testid="setup-banner"
    >
      <span className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold">{progress.complete ? "You're all set up" : "Get set up"}</span>
        <span className="font-mono text-xs text-ink-400 tabular-nums">
          {progress.finished} of {progress.total} done
        </span>
      </span>
      <span className="mt-3 block">
        <SetupBar progress={progress} dark />
      </span>
      <span className="mt-3 block text-sm text-ink-300 group-hover:text-white">
        {progress.next ? `Next: ${progress.next.title} →` : "Open your checklist to put it away →"}
      </span>
    </Link>
  );
}
