import Link from "next/link";
import { redirect } from "next/navigation";
import { skipWelcome } from "@/actions/setup-guide";
import { SubmitButton } from "@/components/forms";
import { Logo } from "@/components/logo";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/lib/db";
import { guideState } from "@/lib/setup-guide";

// The first-sign-in setup wizard for a new business's admin (src/lib/setup-guide.ts): three short steps, then the
// Getting started checklist. Full screen, outside the app's menu, so there's one thing to do.

export const WELCOME_STEPS = [
  { href: "/welcome", label: "Your business" },
  { href: "/welcome/bank", label: "Getting paid" },
  { href: "/welcome/team", label: "Your team" },
] as const;

/** The admin and their settings, or off to the app when there's no wizard to show (an older business, or done). */
export async function loadWelcome() {
  const user = await requireAdmin();
  const settings = await getSettings(user.agencyId);
  const guide = guideState(settings);
  if (!guide.wizard) redirect(settings.setupGuideAt ? "/getting-started" : "/dashboard");
  return { user, settings };
}

export function WelcomeShell({ step, title, subtitle, children }: { step: number; title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <main className="grid min-h-screen lg:grid-cols-[minmax(320px,0.8fr)_1.2fr]">
      <section className="hidden bg-ink-950 p-12 text-white lg:flex lg:flex-col">
        <Logo size={32} />
        <div className="my-auto">
          <p className="font-mono text-[11px] tracking-[0.14em] text-ink-400 uppercase">Setting up</p>
          <ol className="mt-5 space-y-4" aria-label="Setup steps">
            {WELCOME_STEPS.map((s, i) => (
              <li key={s.href} className="flex items-center gap-3" aria-current={i === step ? "step" : undefined}>
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
                    i < step ? "bg-volt-400 text-ink-950" : i === step ? "bg-white text-ink-950" : "bg-white/[0.08] text-ink-400"
                  }`}
                >
                  {i < step ? "✓" : i + 1}
                </span>
                <span className={i === step ? "text-lg font-semibold" : "text-ink-400"}>{s.label}</span>
              </li>
            ))}
            <li className="flex items-center gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-sm text-ink-400">→</span>
              <span className="text-ink-400">Then your checklist: acts, venues and your first booking</span>
            </li>
          </ol>
        </div>
        <p className="text-xs text-ink-500">You can change all of this later in Settings.</p>
      </section>
      <section className="flex justify-center bg-white px-5 py-10 sm:px-10 lg:items-center">
        <div className="w-full max-w-xl">
          <div className="mb-8 flex items-center justify-between lg:hidden">
            <Logo tone="light" size={28} />
            <span className="text-sm text-ink-500">
              Step {step + 1} of {WELCOME_STEPS.length}
            </span>
          </div>
          <h1 className="text-[28px] font-semibold tracking-[-0.02em]">{title}</h1>
          <p className="mt-2 mb-8 text-[15px] text-ink-500">{subtitle}</p>
          {children}
          <form action={skipWelcome} className="mt-10 border-t border-ink-100 pt-5 text-sm text-ink-500">
            Rather look around first?{" "}
            <button type="submit" className="link" data-testid="skip-welcome">
              Skip setup for now
            </button>
            . Everything left is on your Getting started list.
          </form>
        </div>
      </section>
    </main>
  );
}

/** Save and continue, with Skip this step beside it. */
export function WelcomeButtons({ skipTo, saveLabel = "Save and continue" }: { skipTo: string; saveLabel?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-4 pt-2">
      <SubmitButton className="btn btn-primary h-11 px-6" pendingText="Saving…">
        {saveLabel}
      </SubmitButton>
      <Link href={skipTo} className="text-sm text-ink-500 hover:text-ink-950" data-testid="skip-step">
        Skip this step
      </Link>
    </div>
  );
}
