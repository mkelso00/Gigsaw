import type { Prisma } from "@prisma/client";

/** What each kind of message is, in plain words, for the message log. */
export const MESSAGE_KIND_LABELS: Record<string, string> = {
  BOOKING_CHANGE: "Act: offers, changes and answers",
  AVAILABILITY: "Act: are you free?",
  REMINDER: "Act: booking reminder",
  BANK_CHANGE: "Act: bank details changed",
  PAY_DETAILS: "Act: pay details reminder",
  EVENT: "Wedding or event",
  QUOTE: "Proposal",
  ENQUIRY: "Enquiry",
  CONTRACT: "Contract to sign",
  PAYMENT: "Payment",
  CLIENT_ARRIVAL: "Client: act arrived",
  OVERDUE_ALERT: "Overdue alert",
  JOIN: "Invite to join",
  PAY_RUN: "Weekly pay run",
  BILLING: "Monthly billing",
  PASSWORD_RESET: "Password reset",
  WELCOME: "Welcome",
  TEST: "Test",
};

export const messageKindLabel = (kind: string) => MESSAGE_KIND_LABELS[kind] ?? kind;

export const MESSAGE_CHANNEL_LABELS: Record<string, string> = { EMAIL: "Email", SMS: "Text", PUSH: "Phone notification" };

/** How far back the log looks. "all" has no limit in time. */
export const MESSAGE_LOG_PERIODS = [
  { value: "1", label: "Last 24 hours" },
  { value: "2", label: "Last 2 days" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "all", label: "Everything" },
] as const;

export type MessageLogFilter = { days: string; kind: string; channel: string; q: string };

type Params = Record<string, string | string[] | undefined> | URLSearchParams;
const read = (p: Params, key: string) => {
  const v = p instanceof URLSearchParams ? p.get(key) : p[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
};

/** The log's filters from the address bar. Anything unknown falls back to the default (last 7 days, everything). */
export function readMessageLogFilter(p: Params): MessageLogFilter {
  const days = read(p, "days");
  const kind = read(p, "kind");
  const channel = read(p, "channel");
  return {
    days: MESSAGE_LOG_PERIODS.some((x) => x.value === days) ? days : "7",
    kind: /^[A-Z_]{1,40}$/.test(kind) ? kind : "",
    channel: channel in MESSAGE_CHANNEL_LABELS ? channel : "",
    q: read(p, "q").slice(0, 100),
  };
}

/** The database search for one business's messages under these filters. The words search the recipient, subject and text. */
export function messageLogWhere(agencyId: string, f: MessageLogFilter, now = new Date()): Prisma.MessageWhereInput {
  const words = f.q.split(/\s+/).filter(Boolean).slice(0, 6);
  return {
    agencyId,
    ...(f.days !== "all" ? { createdAt: { gte: new Date(now.getTime() - Number(f.days) * 24 * 60 * 60 * 1000) } } : {}),
    ...(f.kind ? { kind: f.kind } : {}),
    ...(f.channel ? { channel: f.channel } : {}),
    // Every word has to appear somewhere in the message: "Smith Crown" finds offers to Smith at the Crown.
    ...(words.length
      ? {
          AND: words.map((w) => ({
            OR: [
              { to: { contains: w, mode: "insensitive" } },
              { subject: { contains: w, mode: "insensitive" } },
              { body: { contains: w, mode: "insensitive" } },
            ],
          })),
        }
      : {}),
  } satisfies Prisma.MessageWhereInput;
}

/** The filters as an address-bar query, leaving out the defaults. */
export function messageLogQuery(f: MessageLogFilter): string {
  const p = new URLSearchParams();
  if (f.days !== "7") p.set("days", f.days);
  if (f.kind) p.set("kind", f.kind);
  if (f.channel) p.set("channel", f.channel);
  if (f.q) p.set("q", f.q);
  const s = p.toString();
  return s ? `?${s}` : "";
}
