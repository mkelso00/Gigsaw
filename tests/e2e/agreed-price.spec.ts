import { expect, test } from "@playwright/test";
import { createAct, createBooking, createWedding, db, someFutureDay, stamp } from "./support/data";
import { hydrated } from "./support/ui";

// Keep the agreed price (VAT included) on a wedding: Tom's example. £1,600 price, acts £1,000, VAT on our share, so
// £1,720 in all; the couple were promised £1,610. After: they pay £1,610, the act still gets £1,000.

test("staff keep a wedding at the price the couple were promised, VAT included", async ({ page }) => {
  const day = someFutureDay();
  const wedding = await createWedding(stamp("E2E Agreed Wedding"), day);
  await db().event.update({ where: { id: wedding.id }, data: { payPlan: "BALANCE_CASH" } });
  const act = await createAct(stamp("E2E Agreed Band"));
  const gig = await createBooking({
    artistId: act.id,
    venueId: null,
    status: "CONFIRMED",
    arriveBy: new Date(`${day}T17:00:00Z`),
    setStart: new Date(`${day}T18:00:00Z`),
    setEnd: new Date(`${day}T22:00:00Z`),
    feeMinor: 160_000,
    artistFeeMinor: 100_000,
  });
  await db().booking.update({ where: { id: gig.id }, data: { eventId: wedding.id, dealType: "BUY_SELL", vatPct: 20, vatOnShare: true, eventType: "WEDDING" } });

  await page.goto(`/events/${wedding.id}`);
  const box = page.getByTestId("agreed-price");
  await expect(box).toContainText("Now £1,720.00.");
  const keep = box.getByRole("button", { name: "Keep this price" });
  await hydrated(keep);
  await box.getByLabel("Keep the agreed price (VAT included)").fill("1610");
  await keep.click();
  const ask = page.getByRole("alert").filter({ hasText: "Keep the price at £1,610.00, VAT included?" });
  await expect(ask).toBeVisible({ timeout: 15_000 });
  await expect(ask).toContainText("VAT £101.67, out of our share: we make £508.33 (was £600.00).");
  await ask.getByRole("button", { name: "Keep this price" }).click();
  await expect(page.getByText("Done: the couple pay £1,610.00 in all, VAT included. We make £508.33.")).toBeVisible({ timeout: 15_000 });
  const after = await db().booking.findUniqueOrThrow({ where: { id: gig.id } });
  expect([after.feeMinor, after.artistFeeMinor]).toEqual([150_833, 100_000]);
});
