import { expect, test } from "@playwright/test";
import { createAct, createBooking, createVenue, db, seededAgency, stamp } from "./support/data";
import { hydrated } from "./support/ui";

// Deleting from a booking's page, with the venue's other upcoming bookings like it: e.g. every Friday 19:00 gig at a
// venue, leaving its 21:00 ones. They go to Archived, so they can be restored.

/** A Friday at hh:00 London time, `weeks` weeks after the first Friday at least 3 weeks away (winter, so London is UTC). */
function friday(weeks: number, hour: number) {
  const d = new Date(Date.now() + 21 * 86_400_000);
  d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7) + weeks * 7);
  d.setUTCHours(hour, 0, 0, 0);
  return { arriveBy: new Date(d.getTime() - 3_600_000), setStart: d, setEnd: new Date(d.getTime() + 7_200_000) };
}

test("delete a booking and every other Friday 19:00 gig at its venue, leaving the 21:00 ones", async ({ page }) => {
  const act = await createAct(stamp("E2E Scope Act"));
  const venue = await createVenue(stamp("E2E Scope Venue"));
  const seven = [];
  for (const w of [0, 1, 2]) seven.push(await createBooking({ artistId: act.id, venueId: venue.id, status: "CONFIRMED", ...friday(w, 19) }));
  const nine = await createBooking({ artistId: act.id, venueId: venue.id, status: "CONFIRMED", ...friday(1, 21) });

  await page.goto(`/bookings/${seven[0].id}`);
  // The booking's day on the calendar is one click away.
  await expect(page.getByTestId("booking-on-calendar")).toHaveAttribute("href", /\/calendar\?view=day&date=\d{4}-\d{2}-\d{2}/);
  const panel = page.getByTestId("delete-booking");
  await expect(panel).toContainText("and every other Friday at 19:00 there (2 more)");
  await expect(panel).toContainText("and every other booking there (3 more)");
  const del = panel.getByRole("button", { name: "Delete" });
  await hydrated(del);
  await panel.getByLabel(/every other Friday at 19:00/).check();
  page.once("dialog", (d) => d.accept());
  await del.click();

  await expect(page).toHaveURL(/\/bookings\?deleted=3/);
  const archived = await db().booking.findMany({ where: { venueId: venue.id }, select: { id: true, archivedAt: true } });
  expect(
    archived
      .filter((b) => b.archivedAt)
      .map((b) => b.id)
      .sort(),
  ).toEqual(seven.map((b) => b.id).sort());
  expect(archived.find((b) => b.id === nine.id)?.archivedAt).toBeNull();
});

test("people brought in as plain people become private customers, one at a time or ticked in bulk", async ({ page }) => {
  const { agencyId } = await seededAgency();
  const tag = stamp("Overture");
  const [one, two, three] = await Promise.all(
    ["Caitlin", "Dan", "Erin"].map((first) =>
      db().person.create({ data: { agencyId, firstName: first, surname: tag, email: `${first.toLowerCase()}-${Date.now()}@example.test` } }),
    ),
  );

  // From the person's page: they become a customer and their page opens.
  await page.goto(`/people/${one.id}`);
  const make = page.getByRole("button", { name: "Make a private customer" });
  await hydrated(make);
  await make.click();
  await expect(page.getByTestId("made-customer")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("link", { name: "Add a wedding or event" })).toBeVisible();
  expect(await db().contact.count({ where: { agencyId, type: "CLIENT", name: `Caitlin ${tag}` } })).toBe(1);
  expect(await db().person.count({ where: { id: one.id } })).toBe(0);

  // In bulk from People, on their own.
  await page.goto(`/people?show=alone&q=${encodeURIComponent(tag)}`);
  const bulk = page.getByRole("button", { name: "Make private customers" });
  for (const p of [two, three]) await page.getByRole("checkbox", { name: `Select ${p.firstName} ${tag}` }).check();
  await expect(page.getByTestId("selection-bar")).toContainText("2 people selected");
  await hydrated(bulk);
  page.once("dialog", (d) => d.accept());
  await bulk.click();
  await expect(page).toHaveURL(/\/contacts\?type=CLIENT/, { timeout: 15_000 });
  await expect(page.getByTestId("made-customers")).toContainText("2 people are now private customers");
  expect(await db().contact.count({ where: { agencyId, type: "CLIENT", name: { endsWith: tag } } })).toBe(3);
});
