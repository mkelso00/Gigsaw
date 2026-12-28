// Bookings, proposal lines and events that run over several days (a weekend festival, a two-day event).
// Plain functions only, for the server and the browser.

import { daysBetween, formatRange } from "./availability";
import { FormError } from "./forms";
import { isDateKey } from "./rota";
import { addDaysToKey, formatDate, localDateKey } from "./time";

/** The longest a single booking or proposal line can run. */
export const MAX_DAYS = 31;

/** The last day typed into a form, or null for one day. Throws when it's before the first day or too far off. */
export function readLastDay(date: string, raw: string): string | null {
  const last = raw.trim();
  if (!last || last === date) return null;
  if (!isDateKey(last)) throw new FormError("Check the last day");
  if (last < date) throw new FormError("The last day can't be before the first day");
  if (daysBetween(date, last) >= MAX_DAYS) throw new FormError(`Something over several days can run for up to ${MAX_DAYS} days`);
  return last;
}

/** Every day from the first to the last, both included. A missing or earlier last day means just the first. */
export function daysOf(first: string, last?: string | null): string[] {
  if (!last || last <= first) return [first];
  const out = [first];
  for (let d = addDaysToKey(first, 1); d <= last && out.length < MAX_DAYS; d = addDaysToKey(d, 1)) out.push(d);
  return out;
}

/** How many days, e.g. 2 for Friday to Saturday. */
export function dayCount(first: string, last?: string | null) {
  return last && last > first ? daysBetween(first, last) + 1 : 1;
}

/** "Fri 3 Jul 2027" for one day, "3–4 Jul 2027 (2 days)" for several. */
export function daysText(first: string, last?: string | null) {
  if (!last || last <= first) return formatRange(first, first);
  return `${formatRange(first, last)} (${dayCount(first, last)} days)`;
}

/** Whether a date falls on one of the days. */
export function onDays(first: string, last: string | null | undefined, dateKey: string) {
  return dateKey >= first && dateKey <= (last && last > first ? last : first);
}

/** A booking's date for people to read: "Sat 4 Jul 2027", or "3–4 Jul 2027 (2 days)" over several days. */
export function gigDate(b: { arriveBy: Date; timezone: string; lastDay?: string | null }) {
  return b.lastDay ? daysText(localDateKey(b.arriveBy, b.timezone), b.lastDay) : formatDate(b.arriveBy, b.timezone);
}
