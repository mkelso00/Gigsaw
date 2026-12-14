import { expect, test } from "@playwright/test";
import { createAct, createBooking, db, stamp } from "./support/data";
import { hydrated } from "./support/ui";

test("gigs added with no venue: find them all with the No venue filter and delete them in one go (to Archived, so it can be undone)", async ({ page }) => {
  const act = await createAct(stamp("E2E No Venue Act"));
  const name = stamp("E2E No venue run");
  const at = (days: number) => {
    const setStart = new Date(Date.now() + days * 86_400_000);
    return { arriveBy: new Date(setStart.getTime() - 3_600_000), setStart, setEnd: new Date(setStart.getTime() + 7_200_000) };
  };
  const gigs: { id: string; reference: string }[] = [];
  for (const d of [20, 27, 34]) gigs.push(await createBooking({ artistId: act.id, venueId: null, status: "PENDING", ...at(d) }));
  await db().booking.updateMany({ where: { id: { in: gigs.map((g) => g.id) } }, data: { eventName: name } });
  // One of them has a payment: it's archived, not deleted, so no money is lost.
  await db().payment.create({ data: { bookingId: gigs[2].id, direction: "IN", kind: "DEPOSIT", amountMinor: 5_000, paidAt: new Date() } });

  await page.goto(`/bookings?venue=none&q=${encodeURIComponent(name)}`);
  await expect(page.getByRole("row").filter({ hasText: "No venue" })).toHaveCount(3);
  const del = page.getByRole("button", { name: "Delete selected" });
  await hydrated(del);
  for (const g of gigs) await page.getByRole("checkbox", { name: `Select ${g.reference}` }).check();
  page.once("dialog", (d) => d.accept());
  await del.click();

  // They go to Archived, not out of the database, so a mistake can be put right with Restore.
  await expect.poll(() => db().booking.count({ where: { id: { in: gigs.map((g) => g.id) }, archivedAt: { not: null } } }), { timeout: 20_000 }).toBe(3);
  await expect(page).toHaveURL(/venue=none/);
  expect(await db().booking.count({ where: { id: { in: gigs.map((g) => g.id) } } })).toBe(3);
});

test("ticking bookings brings up a bar at the bottom: how many are selected, and delete from there", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const act = await createAct(stamp("E2E Bar Act"));
  const name = stamp("E2E Bar run");
  const gigs: { id: string; reference: string }[] = [];
  for (const d of [40, 47]) {
    const setStart = new Date(Date.now() + d * 86_400_000);
    gigs.push(
      await createBooking({
        artistId: act.id,
        venueId: null,
        status: "PENDING",
        arriveBy: setStart,
        setStart,
        setEnd: new Date(setStart.getTime() + 7_200_000),
      }),
    );
  }
  await db().booking.updateMany({ where: { id: { in: gigs.map((g) => g.id) } }, data: { eventName: name } });

  await page.goto(`/bookings?venue=none&q=${encodeURIComponent(name)}`);
  const bar = page.getByTestId("selection-bar");
  await expect(bar).toHaveCount(0);
  const first = page.getByRole("checkbox", { name: `Select ${gigs[0].reference}` });
  await hydrated(first);
  for (const g of gigs) await page.getByRole("checkbox", { name: `Select ${g.reference}` }).check();
  await expect(bar).toContainText("2 bookings selected");
  await expect(bar).toBeInViewport();

  page.once("dialog", (d) => d.accept());
  await bar.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(() => db().booking.count({ where: { id: { in: gigs.map((g) => g.id) }, archivedAt: null } }), { timeout: 20_000 }).toBe(0);
  expect(await db().booking.count({ where: { id: { in: gigs.map((g) => g.id) } } })).toBe(2);
});
