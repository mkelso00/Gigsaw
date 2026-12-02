// The rulebook for a booking's status: which changes are allowed, which need an act, which need the
// double-booking check, and when a gig counts as settled. Pure (no database), so every rule is tested
// in tests/booking-status.test.ts. Server actions and lib code ask here rather than writing their own.
//
// The life of a gig: Pending → Awaiting confirmation → Confirmed → Settled, with Enquiry, On hold and
// Cancelled alongside (src/lib/constants.ts). The rules are kept deliberately few:
//   - Any open gig (Enquiry, Pending, Awaiting, On hold, Confirmed) can move to any other open status, or be cancelled.
//   - Only a Confirmed gig can be Settled, and only once it has started (money for a future gig isn't settled).
//   - A Settled gig can only go back to Confirmed (to undo settling it by mistake).
//   - A Cancelled gig can be reopened as an Enquiry, Pending, On hold or Awaiting confirmation, never straight to
//     Confirmed or Settled: it goes through the usual steps again, so the act is asked or told afresh.
//   - Reopening (from Enquiry or Cancelled into a status that holds the act's time) runs the double-booking
//     check again, because other gigs may have been booked in its place meanwhile.

import { BOOKING_STATUS_LABELS, BOOKING_STATUSES, LIVE_STATUSES, NEEDS_ACT, type BookingStatus } from "@/lib/constants";

const OPEN: BookingStatus[] = ["ENQUIRY", "PENDING", "AWAITING", "HOLD", "CONFIRMED"];

const NEXT: Record<BookingStatus, readonly BookingStatus[]> = {
  ENQUIRY: ["PENDING", "AWAITING", "HOLD", "CONFIRMED", "CANCELLED"],
  PENDING: ["ENQUIRY", "AWAITING", "HOLD", "CONFIRMED", "CANCELLED"],
  AWAITING: ["ENQUIRY", "PENDING", "HOLD", "CONFIRMED", "CANCELLED"],
  HOLD: ["ENQUIRY", "PENDING", "AWAITING", "CONFIRMED", "CANCELLED"],
  CONFIRMED: ["ENQUIRY", "PENDING", "AWAITING", "HOLD", "SETTLED", "CANCELLED"],
  SETTLED: ["CONFIRMED"],
  CANCELLED: ["ENQUIRY", "PENDING", "AWAITING", "HOLD"],
};

export const isBookingStatus = (s: string): s is BookingStatus => (BOOKING_STATUSES as readonly string[]).includes(s);

const label = (s: string) => BOOKING_STATUS_LABELS[s as BookingStatus] ?? s;

/**
 * Whether a gig in this status must have an act. A wedding or event's gig can be On hold without one: a
 * proposal line with "act to be confirmed" is held until the wedding is booked, and staff must be able to
 * edit it meanwhile without making it Pending, as if it were booked already.
 */
export function needsAct(status: string, inEvent: boolean) {
  return NEEDS_ACT.includes(status as BookingStatus) && !(inEvent && status === "HOLD");
}

/** The gig as the status rules see it. */
export type StatusGig = { artistId: string | null; eventId?: string | null; setStart: Date };

export type StatusCheck = { ok: true } | { ok: false; reason: string };

/**
 * Can this gig go from one status to another? The reason, when it can't, is written for the person
 * who asked. Staying in the same status is always fine (nothing changes).
 */
export function checkStatusChange(from: string, to: string, gig: StatusGig, now = new Date()): StatusCheck {
  if (from === to) return { ok: true };
  if (!isBookingStatus(to)) return { ok: false, reason: "Choose a status from the list." };
  // An unknown old status (data from before these rules) can move to any open status.
  const allowed = isBookingStatus(from) ? NEXT[from] : OPEN;
  if (!allowed.includes(to)) {
    if (from === "CANCELLED")
      return { ok: false, reason: `A cancelled booking can't go straight to ${label(to)}. Reopen it as Pending (or Awaiting confirmation) first.` };
    if (from === "SETTLED") return { ok: false, reason: `A settled booking can only go back to Confirmed. Set it to Confirmed first.` };
    if (to === "SETTLED") return { ok: false, reason: "Only a confirmed booking can be settled. Confirm it first." };
    return { ok: false, reason: `A booking can't go from ${label(from)} to ${label(to)}.` };
  }
  if (to === "SETTLED" && gig.setStart > now) return { ok: false, reason: "This gig hasn't happened yet, so it can't be settled. Leave it Confirmed until it has." };
  if (!gig.artistId && needsAct(to, !!gig.eventId)) return { ok: false, reason: `Add an act first (Edit), then set it to ${label(to)}.` };
  return { ok: true };
}

/** The statuses a gig can be given from where it is now, its own status first, for a status picker. */
export function statusChoices(from: string, gig: StatusGig, now = new Date()): BookingStatus[] {
  const own = isBookingStatus(from) ? [from] : [];
  // The act is left out here: the picker shows a status that needs one, and saving says to add it.
  const reachable = BOOKING_STATUSES.filter((s) => s !== from && checkStatusChange(from, s, { ...gig, artistId: gig.artistId ?? "?" }, now).ok);
  return [...own, ...reachable];
}

/**
 * Does this change need the double-booking check? Yes when the gig starts holding the act's time
 * again: from an Enquiry or a cancellation into Pending, Awaiting, On hold, Confirmed or Settled.
 */
export function reopensTime(from: string, to: string) {
  return !LIVE_STATUSES.includes(from as BookingStatus) && LIVE_STATUSES.includes(to as BookingStatus);
}

/** Paid in full both ways and the gig has happened: a Confirmed gig is now Settled. */
export function settlesNow(g: { status: string; setStart: Date }, owed: { toCollect: number; toPay: number }, now = new Date()) {
  return g.status === "CONFIRMED" && g.setStart < now && owed.toCollect === 0 && owed.toPay === 0;
}

/**
 * Every status change Gigsaw makes by itself, so a test can check each one is allowed by the rules above.
 * When adding an automatic change, add it here too.
 */
export const AUTOMATIC_CHANGES: readonly { from: BookingStatus; to: BookingStatus; why: string }[] = [
  { from: "AWAITING", to: "CONFIRMED", why: "The act accepts the offer (src/lib/offers.ts)" },
  { from: "CONFIRMED", to: "SETTLED", why: "Paid in and out after the gig (markPaid, act invoices marked paid)" },
  { from: "SETTLED", to: "CONFIRMED", why: "Undoing an act invoice payment that settled it" },
  { from: "ENQUIRY", to: "HOLD", why: "A wedding's contract is signed (src/actions/contracts.ts)" },
  { from: "ENQUIRY", to: "PENDING", why: "A contract is signed (src/actions/contracts.ts)" },
  { from: "HOLD", to: "PENDING", why: "A contract is signed, or the wedding deposit books it without an act (src/lib/secure-event.ts)" },
  { from: "HOLD", to: "CONFIRMED", why: "The wedding deposit books it (src/lib/secure-event.ts)" },
  { from: "ENQUIRY", to: "CANCELLED", why: "A lapsed lead is closed, or a proposal replaces the enquiry booking" },
  { from: "HOLD", to: "CANCELLED", why: "A lapsed lead is closed (src/lib/lapsed-leads.ts)" },
];
