import { isDateKey } from "./rota";
import { addDaysToKey } from "./time";

// Team members' time off: who in the office is off, and when, shown on the calendar for everyone.

export type TimeOffEntry = { id: string; userId: string; name: string; startDate: string; endDate: string; note: string };

/** How far back time off can be booked: enough to log last week's sick day, not to rewrite history. */
const BACK_DAYS = 31;
const MAX_DAYS = 366;

/** Check a From and optional To date. The To date defaults to the From date (a single day off). */
export function checkTimeOffRange(start: string, end: string, today: string): { startDate: string; endDate: string } | { error: string } {
  if (!isDateKey(start)) return { error: "Choose the first day off" };
  const endDate = end || start;
  if (!isDateKey(endDate)) return { error: "Choose the last day off" };
  if (endDate < start) return { error: "The last day can't be before the first day" };
  if (endDate < addDaysToKey(today, -BACK_DAYS)) return { error: "That's more than a month ago" };
  if (addDaysToKey(start, MAX_DAYS) <= endDate) return { error: "Book up to a year off at a time" };
  return { startDate: start, endDate };
}

/** Time off that covers this day. */
export function offOn<T extends { startDate: string; endDate: string }>(entries: T[], dateKey: string): T[] {
  return entries.filter((e) => e.startDate <= dateKey && dateKey <= e.endDate);
}

/** "Lucy, Holiday" for chips and lists. */
export function timeOffText(e: Pick<TimeOffEntry, "name" | "note">) {
  return `${e.name}${e.note ? `, ${e.note}` : ""}`;
}
