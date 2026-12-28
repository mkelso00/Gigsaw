import { expect, test } from "@playwright/test";
import { createAct, createVenue, db, dayFromToday, seededAgency, stamp } from "./support/data";
import { follow, hydrated, pickFromCombobox } from "./support/ui";

// Over several days: a team member's time off, booked from the calendar and shown on it; and a booking over two days,
// shown on both days of the calendar with "Day 1 of 2" and "Day 2 of 2".

test("book time off from the calendar and see it on the calendar's days", async ({ page }) => {
  const { agencyId } = await seededAgency();
  const name = stamp("E2E Lucy");
  const lucy = await db().user.create({
    data: { agencyId, name, email: `${name.replace(/\W+/g, "-").toLowerCase()}@e2e.gigsaw.invalid`, passwordHash: "x", role: "AGENT" },
  });
  const from = dayFromToday(20 + Math.floor(Math.random() * 200));
  const to = new Date(Date.parse(`${from}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

  await page.goto(`/calendar?view=week&date=${from}`);
  await follow(page, page.getByTestId("book-time-off"), page.getByRole("heading", { level: 1, name: "Time off" }));
  const book = page.getByRole("button", { name: "Book time off" });
  await hydrated(book);
  await page.getByTestId("time-off-who").selectOption(lucy.id);
  await expect(page.getByLabel("From")).toHaveValue(from);
  await page.getByLabel("To (leave blank for one day)").fill(to);
  await page.getByLabel("Note (optional)").fill("Holiday");
  await book.click();
  await expect(page.getByText(`${name} is off`)).toBeVisible();
  await expect(page.getByTestId("time-off-list")).toContainText(name);

  // On the calendar for both days, for everyone, whatever the filter.
  await page.goto(`/calendar?view=week&date=${from}`);
  await expect(page.getByTestId("time-off-chip").filter({ hasText: `Off: ${name}, Holiday` })).toHaveCount(to.slice(0, 10) <= addWeekEnd(from) ? 2 : 1);
  await page.goto(`/calendar?view=day&date=${to}`);
  await expect(page.getByTestId("day-time-off")).toContainText(`${name}, Holiday`);
});

test("a booking over two days shows on both days of the calendar", async ({ page }) => {
  const act = await createAct(stamp("E2E Weekend Act"));
  const venue = await createVenue(stamp("E2E Weekend Field"));
  // A Monday, so both days are in the same calendar week.
  const base = new Date(Date.now() + (40 + Math.floor(Math.random() * 200)) * 86_400_000);
  base.setUTCDate(base.getUTCDate() + ((8 - base.getUTCDay()) % 7));
  const day1 = base.toISOString().slice(0, 10);
  const day2 = new Date(base.getTime() + 86_400_000).toISOString().slice(0, 10);

  await page.goto("/bookings/new");
  const create = page.getByRole("button", { name: "Create booking" });
  await hydrated(create);
  const form = page.locator("form").filter({ has: create });
  await pickFromCombobox(page, form.getByLabel("Act", { exact: true }), act.name);
  await pickFromCombobox(page, form.getByLabel("Venue", { exact: true }), venue.name);
  await form.getByLabel("Date", { exact: true }).fill(day1);
  await form.getByLabel("Last day (optional)").fill(day2);
  await form.getByLabel("Start", { exact: true }).fill("12:00");
  await form.getByLabel("Finish", { exact: true }).fill("18:00");
  await create.click();
  await expect(page).toHaveURL(/\/bookings\/[^/]+$/, { timeout: 20_000 });
  await expect(page.getByText("(2 days)").first()).toBeVisible();
  const saved = await db().booking.findFirstOrThrow({ where: { artistId: act.id }, select: { lastDay: true } });
  expect(saved.lastDay).toBe(day2);

  await page.goto(`/calendar?view=week&date=${day1}&colour=artist`);
  const chips = page.getByRole("link").filter({ hasText: act.name });
  await expect(chips).toHaveCount(2);
  await expect(chips.filter({ hasText: "Day 1 of 2" })).toHaveCount(1);
  await expect(chips.filter({ hasText: "Day 2 of 2" })).toHaveCount(1);
});

/** The Sunday of the calendar week (Monday to Sunday) that a day is in. */
function addWeekEnd(day: string) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
}
