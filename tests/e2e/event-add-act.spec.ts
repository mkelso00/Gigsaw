import { expect, test } from "@playwright/test";
import { createAct, createBooking, createWedding, db, stamp } from "./support/data";

// A wedding's Add an act form: open on a wedding with no acts yet, folded behind "Add another act" once there's one,
// so it isn't mistaken for the booked act's details.
test("Add an act is open on an empty wedding, and behind a button once an act is booked", async ({ page }) => {
  const wedding = await createWedding(stamp("E2E Fold Wedding"));
  await page.goto(`/events/${wedding.id}`);
  const add = page.getByTestId("add-event-act");
  await expect(add.getByRole("button", { name: "Add act" })).toBeVisible();

  const act = await createAct(stamp("E2E Fold Act"));
  const start = new Date(`${wedding.date}T19:00:00Z`);
  const b = await createBooking({
    artistId: act.id,
    venueId: null,
    status: "CONFIRMED",
    arriveBy: start,
    setStart: start,
    setEnd: new Date(start.getTime() + 7_200_000),
  });
  await db().booking.update({ where: { id: b.id }, data: { eventId: wedding.id } });

  await page.reload();
  await expect(add.getByRole("button", { name: "Add act" })).toBeHidden();
  await add.getByText("Add another act").click();
  await expect(add.getByRole("button", { name: "Add act" })).toBeVisible();
});
