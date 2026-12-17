import "server-only";
import { prisma } from "@/lib/db";

// Guided setup for a new business. When a business is added (by Gigsaw in the Owner area, or by signing up), its first
// admin is taken through a short wizard on first sign-in (/welcome: business details, bank details, team), then has a
// Getting started checklist (/getting-started) for the rest. Each step ticks itself off from the business's own data,
// so there's nothing to mark by hand. Businesses set up before this (setupGuideAt null) never see it.

export type SetupStepKey = "business" | "logo" | "bank" | "team" | "acts" | "venues" | "customers" | "testEmail" | "firstBooking" | "demo";

export type SetupAction = { label: string; href: string; primary?: boolean };

export type SetupStep = {
  key: SetupStepKey;
  title: string;
  /** Why it matters and what to do, in a sentence or two. */
  why: string;
  actions: SetupAction[];
  /** Where "Open" goes once it's done, when that's not the first action (e.g. the acts list, not the import page). */
  openHref?: string;
  /** Can be skipped ("It's just me", "Not yet"); skipped steps count as done for the progress. */
  optional: boolean;
  done: boolean;
  skipped: boolean;
};

export type SetupProgress = {
  steps: SetupStep[];
  /** Done or skipped. */
  finished: number;
  total: number;
  complete: boolean;
  /** The first step still to do, to point at. */
  next: SetupStep | null;
};

const OPTIONAL: SetupStepKey[] = ["logo", "team", "customers", "testEmail"];

/** The skipped step keys stored in Settings.setupSkipped. */
export function readSkipped(raw: string): Set<SetupStepKey> {
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is SetupStepKey => (OPTIONAL as string[]).includes(s)),
  );
}

/** Whether a step can be skipped. */
export function canSkip(key: string): key is SetupStepKey {
  return (OPTIONAL as string[]).includes(key);
}

type Facts = {
  hasAddress: boolean;
  hasEmail: boolean;
  hasLogo: boolean;
  hasBank: boolean;
  teamSize: number;
  acts: number;
  venues: number;
  customers: number;
  testEmailSent: boolean;
  bookings: number;
  demo: boolean;
};

/** The steps, in order, from what the business has done so far. Pure, so it's tested without a database. */
export function buildSteps(f: Facts, skippedRaw: string): SetupStep[] {
  const skipped = readSkipped(skippedRaw);
  const step = (key: SetupStepKey, title: string, why: string, actions: SetupAction[], done: boolean, openHref?: string): SetupStep => {
    const optional = OPTIONAL.includes(key);
    return { key, title, why, actions, openHref, optional, done, skipped: !done && optional && skipped.has(key) };
  };
  const steps: SetupStep[] = [
    step(
      "business",
      "Your business details",
      "Your business email and address go on every email, contract and invoice, and customers' replies come to that email.",
      [{ label: "Add your details", href: "/settings/general", primary: true }],
      f.hasEmail && f.hasAddress,
    ),
    step(
      "logo",
      "Your logo",
      "Your logo and colours at the top of every email you send: offers, proposals, invoices and reminders.",
      [{ label: "Add your logo", href: "/settings/email-design", primary: true }],
      f.hasLogo,
    ),
    step(
      "bank",
      "Bank details for invoices",
      "Shown on invoices and proposals so venues and customers know where to pay.",
      [{ label: "Add bank details", href: "/settings/documents#bank-details", primary: true }],
      f.hasBank,
    ),
    step(
      "team",
      "Add your team",
      "Give each person who takes bookings their own login. They get an email to set their own password.",
      [{ label: "Add a team member", href: "/settings/users", primary: true }],
      f.teamSize > 1,
    ),
    step(
      "acts",
      "Add your acts",
      "Your singers, duos, bands and DJs. Bring them in from a spreadsheet or add them one at a time, then send each one a link to sign up so they see their gigs and get paid.",
      [
        { label: "Import from a spreadsheet", href: "/artists/import#template-acts", primary: true },
        { label: "Add an act", href: "/artists/new" },
      ],
      f.acts > 0,
      "/artists",
    ),
    step(
      "venues",
      "Add your venues",
      "The bars, hotels and clubs you book for. On each venue you can set its weekly music schedule, so the regular gigs fill in by themselves.",
      [
        { label: "Import from a spreadsheet", href: "/artists/import#template-venues", primary: true },
        { label: "Add a venue", href: "/venues/new" },
      ],
      f.venues > 0,
      "/venues",
    ),
    step(
      "customers",
      "Your companies and customers",
      "The companies who pay for gigs, and private customers for weddings and parties. Add them as they come, or bring across the ones you have.",
      [
        { label: "Add a company", href: "/contacts/new", primary: true },
        { label: "Add a private customer", href: "/contacts/new?type=CLIENT" },
      ],
      f.customers > 0,
      "/contacts",
    ),
    step(
      "testEmail",
      "Send yourself a test email",
      "Check emails from Gigsaw reach your inbox before acts and customers start getting them.",
      [{ label: "Send a test", href: "/settings/notifications", primary: true }],
      f.testEmailSent,
    ),
    step(
      "firstBooking",
      "Make your first booking",
      "Choose the act, venue, date and fees. Gigsaw can send the act an offer to accept straight away.",
      [{ label: "New booking", href: "/bookings/new", primary: true }],
      f.bookings > 0,
      "/bookings",
    ),
  ];
  // Only while there's sample data: it's easy to forget, and it's mixed in with the real thing.
  if (f.demo)
    steps.push(
      step(
        "demo",
        "Clear the sample data",
        "The sample acts, venues and bookings are there to try things out. Remove them when you're ready to go live: your own data is untouched.",
        [{ label: "Remove sample data", href: "/settings/demo", primary: true }],
        false,
      ),
    );
  return steps;
}

export function progressOf(steps: SetupStep[]): SetupProgress {
  const finished = steps.filter((s) => s.done || s.skipped).length;
  return { steps, finished, total: steps.length, complete: finished === steps.length, next: steps.find((s) => !s.done && !s.skipped) ?? null };
}

/** Where a business is with setup, worked out from its data. */
export async function loadSetupProgress(agencyId: string): Promise<SetupProgress> {
  const real = { agencyId, demo: false };
  const [settings, logo, teamSize, acts, venues, customers, testEmail, bookings, demoActs, demoBookings] = await Promise.all([
    prisma.settings.findUnique({
      where: { agencyId },
      select: { agencyEmail: true, agencyAddress: true, bankAccountName: true, bankAccountNumber: true, setupSkipped: true },
    }),
    prisma.brandLogo.count({ where: { agencyId } }),
    prisma.user.count({ where: { ...real, role: { in: ["ADMIN", "AGENT"] } } }),
    prisma.artist.count({ where: { ...real, archivedAt: null } }),
    prisma.venue.count({ where: real }),
    prisma.contact.count({ where: real }),
    prisma.message.count({ where: { agencyId, kind: "TEST", status: "SENT" } }),
    prisma.booking.count({ where: real }),
    prisma.artist.count({ where: { agencyId, demo: true } }),
    prisma.booking.count({ where: { agencyId, demo: true } }),
  ]);
  const steps = buildSteps(
    {
      hasEmail: !!settings?.agencyEmail.trim(),
      hasAddress: !!settings?.agencyAddress.trim(),
      hasLogo: logo > 0,
      hasBank: !!settings?.bankAccountName.trim() && !!settings?.bankAccountNumber.trim(),
      teamSize,
      acts,
      venues,
      customers,
      testEmailSent: testEmail > 0,
      bookings,
      demo: demoActs + demoBookings > 0,
    },
    settings?.setupSkipped ?? "",
  );
  return progressOf(steps);
}

/** Whether the business's admins see the guide at all, and which part. */
export function guideState(s: { setupGuideAt: Date | null; setupWizardDoneAt: Date | null; setupClosedAt: Date | null }) {
  const on = !!s.setupGuideAt;
  return { wizard: on && !s.setupWizardDoneAt, checklist: on && !s.setupClosedAt };
}
