// Alerts sent to internal users, which each person can turn off for themselves in their profile.

export const STAFF_ALERTS = [
  { key: "LATE", label: "An act is late", hint: "When a booking's call time passes with no check-in.", channels: ["email", "text"] },
  { key: "DECLINED", label: "An act turns down a booking", hint: "So you can find someone else.", channels: ["email", "text"] },
  { key: "ACCEPTED", label: "An act accepts a booking", hint: "The booking is confirmed straight away.", channels: ["email"] },
  { key: "SIGNED", label: "A customer signs a contract", hint: "Bookings and weddings where you're the lead agent.", channels: ["email"] },
  { key: "PLANNER", label: "A customer fills in their planner", hint: "Weddings and events: the running order and details are in.", channels: ["email"] },
  { key: "REVIEW", label: "A customer rates the acts", hint: "After a wedding or event, from the link in the thank-you email.", channels: ["email"] },
  { key: "QUOTE", label: "A customer answers a proposal", hint: "Accepted or declined, on proposals where you're the lead agent.", channels: ["email", "push"] },
  { key: "PAID", label: "A venue or customer pays by card", hint: "From a payment link, on bookings and events you lead.", channels: ["email"] },
  {
    key: "ENQUIRY",
    label: "A new lead comes in",
    hint: "From the enquiry form on your website, if Settings sends them to you. Phone notifications need turning on below.",
    channels: ["email", "push"],
  },
] as const;

export type StaffAlert = (typeof STAFF_ALERTS)[number]["key"];
export type Channel = "email" | "text" | "push";
export const CHANNEL_LABELS: Record<Channel, string> = { email: "Email", text: "Text", push: "Phone" };
type Prefs = Partial<Record<string, Partial<Record<Channel, boolean>>>>;

/** Whether this person wants this alert by this channel. Everything is on unless turned off. */
export function wants(prefs: unknown, key: StaffAlert, channel: Channel): boolean {
  const p = (prefs && typeof prefs === "object" ? prefs : {}) as Prefs;
  return p[key]?.[channel] !== false;
}

/** Read the profile form's switches into a prefs object. */
export function prefsFromForm(form: FormData): Prefs {
  const out: Prefs = {};
  for (const a of STAFF_ALERTS) {
    out[a.key] = {};
    for (const c of a.channels) out[a.key]![c] = form.get(`${a.key}:${c}`) === "on";
  }
  return out;
}
