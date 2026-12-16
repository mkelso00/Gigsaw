import { expect, test } from "@playwright/test";
import { createAct, createBooking, createVenue, createWedding, db, stamp } from "./support/data";

// The main calendar's Type filter (weddings and events, venue gigs, or one type), and a wedding's gig opening
// under Wedding bookings in the menu, not Venue bookings.

test("the calendar shows just weddings, or just venue gigs; a wedding's gig sits under Wedding bookings", async ({ page }) => {
  const act = await createAct(stamp("E2E Type Act"));
  const venue = await createVenue(stamp("E2E Type Hall"));
  const now = new Date();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 1)).toISOString().slice(0, 7);
  const at = (day: number) => new Date(`${month}-${String(day).padStart(2, "0")}T19:00:00Z`);
  const pubGig = await createBooking({ artistId: act.id, venueId: venue.id, status: "CONFIRMED", arriveBy: at(10), setStart: at(10), setEnd: at(10) });
  const wedding = await createWedding(stamp("E2E Type wedding"));
  const weddingGig = await createBooking({ artistId: act.id, venueId: venue.id, status: "CONFIRMED", arriveBy: at(12), setStart: at(12), setEnd: at(12) });
  await db().booking.update({ where: { id: weddingGig.id }, data: { eventId: wedding.id, eventType: "WEDDING" } });

  // A wedding's gig opens the wedding, at that act; any other gig opens its booking.
  const gigLink = (id: string) => page.locator(`a[href="/bookings/${id}"], a[href="/events/${wedding.id}#gig-${id}"]`);
  const show = (type: string) => page.goto(`/calendar?view=month&date=${month}-10&artist=${act.id}${type ? `&type=${type}` : ""}`);

  await show("");
  await expect(page.locator(`a[href="/events/${wedding.id}#gig-${weddingGig.id}"]`)).toBeVisible();
  await expect(gigLink(pubGig.id)).toBeVisible();
  await expect(gigLink(weddingGig.id)).toBeVisible();
  await show("WEDDING");
  await expect(gigLink(weddingGig.id)).toBeVisible();
  await expect(gigLink(pubGig.id)).toHaveCount(0);
  await show("VENUE");
  await expect(gigLink(pubGig.id)).toBeVisible();
  await expect(gigLink(weddingGig.id)).toHaveCount(0);

  await page.goto(`/bookings/${weddingGig.id}`);
  // Its booking page points back to the wedding, where the customer, payments and other acts are.
  await expect(page.getByTestId("part-of-event").getByRole("link", { name: `Back to ${wedding.name}` })).toHaveAttribute(
    "href",
    `/events/${wedding.id}#gig-${weddingGig.id}`,
  );
  await expect(page.getByRole("link", { name: "Wedding bookings" }).first()).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Venue bookings" }).first()).not.toHaveAttribute("aria-current", "page");
  await page.goto(`/bookings/${pubGig.id}`);
  await expect(page.getByRole("link", { name: "Venue bookings" }).first()).toHaveAttribute("aria-current", "page");
});
