import type { Metadata } from "next";
import Link from "next/link";
import { setSetupGuideClosed, setSetupStepSkipped } from "@/actions/setup-guide";
import { SetupBar } from "@/components/setup-progress";
import { PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/lib/db";
import { loadSetupProgress } from "@/lib/setup-guide";

export const metadata: Metadata = { title: "Getting started" };

// A new business's setup checklist (src/lib/setup-guide.ts). Steps tick themselves off from the business's own data;
// optional ones can be skipped. Reached from the dashboard banner and Settings.
export default async function GettingStarted({ searchParams }: { searchParams: Promise<{ welcome?: string }> }) {
  const user = await requireAdmin();
  const [{ welcome }, settings, progress] = await Promise.all([searchParams, getSettings(user.agencyId), loadSetupProgress(user.agencyId)]);
  const closed = !!settings.setupClosedAt || !settings.setupGuideAt;
  return (
    <div className="mx-auto max-w-[820px]">
      <PageHeader
        title="Getting started"
        subtitle={
          progress.complete
            ? "Everything's set up. You're ready to go."
            : "Work down the list at your own pace. Each step ticks itself off once it's done, and you can use Gigsaw as normal in between."
        }
      />
      {welcome && (
        <p className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status" data-testid="welcome-done">
          The basics are saved. Next, bring in your acts and venues, then make your first booking.
        </p>
      )}
      <div className="mb-6">
        <div className="mb-2 flex items-baseline justify-between text-sm">
          <span className="font-medium">
            {progress.finished} of {progress.total} done
          </span>
          {progress.next && <span className="text-ink-500">Next: {progress.next.title}</span>}
        </div>
        <SetupBar progress={progress} />
      </div>

      <ol className="overflow-hidden rounded-[var(--radius-card)] border border-ink-200 bg-white" data-testid="setup-steps">
        {progress.steps.map((s, i) => {
          const current = progress.next?.key === s.key;
          const finished = s.done || s.skipped;
          return (
            <li
              key={s.key}
              className={`flex gap-4 px-5 py-4 ${i > 0 ? "border-t border-ink-100" : ""} ${current ? "bg-volt-400/10" : ""}`}
              data-testid={`setup-step-${s.key}`}
              data-state={s.done ? "done" : s.skipped ? "skipped" : "todo"}
            >
              <span
                className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
                  s.done ? "bg-volt-400 text-ink-950" : s.skipped ? "bg-ink-100 text-ink-400" : "bg-ink-950 text-white"
                }`}
                aria-hidden
              >
                {s.done ? "✓" : s.skipped ? "–" : i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <h2 className={`font-semibold ${finished ? "text-ink-500" : ""}`}>{s.title}</h2>
                  {s.optional && !finished && <span className="text-xs text-ink-500">Optional</span>}
                  {s.done && <span className="text-xs font-medium text-emerald-700">Done</span>}
                  {s.skipped && <span className="text-xs text-ink-500">Skipped</span>}
                </div>
                {!finished && <p className="mt-1 text-sm text-ink-600">{s.why}</p>}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {s.done ? (
                    <Link href={s.openHref ?? s.actions[0].href} className="btn btn-sm">
                      Open
                    </Link>
                  ) : (
                    !s.skipped &&
                    s.actions.map((a) => (
                      <Link key={a.href} href={a.href} className={`btn btn-sm ${a.primary ? "btn-primary" : ""}`}>
                        {a.label}
                      </Link>
                    ))
                  )}
                  {s.optional && !s.done && (
                    <form action={setSetupStepSkipped.bind(null, s.key, !s.skipped)}>
                      <button type="submit" className="px-2 text-sm text-ink-500 hover:text-ink-950">
                        {s.skipped ? "Undo skip" : s.key === "team" ? "It's just me" : "Skip"}
                      </button>
                    </form>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 text-sm text-ink-500">
        {closed ? (
          <>
            <span>This list is off your dashboard.</span>
            <form action={setSetupGuideClosed.bind(null, false)}>
              <button type="submit" className="link">
                Show it on the dashboard again
              </button>
            </form>
          </>
        ) : (
          <>
            <span>{progress.complete ? "All done." : "Finished with the list? You can still find it under Settings."}</span>
            <form action={setSetupGuideClosed.bind(null, true)}>
              <button type="submit" className={progress.complete ? "btn btn-primary" : "link"} data-testid="close-setup">
                {progress.complete ? "Put this list away" : "Hide it from the dashboard"}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
