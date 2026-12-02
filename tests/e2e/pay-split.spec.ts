import { expect, test, type Page } from "@playwright/test";
import { ADMIN_STATE } from "./support/env";
import { createAct, createBooking, createMemberLogin, db, seededAgency, stamp } from "./support/data";
import { hydrated, signIn } from "./support/ui";

// Splitting a band's pay between its members (src/lib/pay-split.ts): staff set the split on the act's page, a stand-in
// takes the share of the member they replace, the weekly pay run pays each person on their own line, and a member sees
// only their own share of a gig.

test.use({ storageState: { cookies: [], origins: [] } });

/** A Monday ("YYYY-MM-DD") 2 to 15 years back, picked at random so parallel tests and runs don't share a week. */
function oldWeek() {
  const today = new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" }) + "T12:00:00Z");
  const monday = new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * 86_400_000);
  const weeksBack = 100 + Math.floor(Math.random() * 700);
  return new Date(monday.getTime() - weeksBack * 7 * 86_400_000).toISOString().slice(0, 10);
}

const row = (page: Page, name: string) => page.getByTestId("pay-row").filter({ has: page.getByTestId("pay-name").getByText(name, { exact: true }) });

test("set a band's split, and the pay run pays each member their share, a stand-in included", async ({ page, browser }) => {
  const { agencyId } = await seededAgency();
  const tag = stamp("");
  const week = oldWeek();
  const act = await createAct(stamp("E2E Split Band"));
  const ann = await createMemberLogin(act.id, "Ann", `Split${tag}`, { details: "11112222" });
  const ben = await createMemberLogin(act.id, "Ben", `Split${tag}`, { details: "33334444" });
  const cat = await createMemberLogin(act.id, "Cat", `Split${tag}`, { details: "55556666" });
  await db().artist.update({ where: { id: act.id }, data: { leadPersonId: ann.person.id } });
  const dep = await db().person.create({
    data: {
      agencyId,
      firstName: "Dee",
      surname: `Dep${tag}`,
      bankAccountName: "DEE DEP",
      bankSortCode: "10-20-30",
      bankAccountNumber: "77778888",
      address: "9 Dep Road\nLeeds",
      detailsCompletedAt: new Date(),
    },
  });
  // Two gigs that week, £300 to the band each; Cat is off the second and Dee stands in for her.
  const gigs = [];
  for (const d of [1, 4]) {
    const setStart = new Date(`${week}T19:00:00Z`);
    setStart.setUTCDate(setStart.getUTCDate() + d);
    gigs.push(
      await createBooking({
        artistId: act.id,
        venueId: null,
        status: "CONFIRMED",
        arriveBy: new Date(setStart.getTime() - 3_600_000),
        setStart,
        setEnd: new Date(setStart.getTime() + 2 * 3_600_000),
        feeMinor: 50_000,
        artistFeeMinor: 30_000,
      }),
    );
  }
  await db().bookingLineup.createMany({
    data: [
      { bookingId: gigs[1].id, personId: cat.person.id, change: "OUT" },
      { bookingId: gigs[1].id, personId: dep.id, change: "IN" },
    ],
  });

  const staff = await browser.newContext({ storageState: ADMIN_STATE });
  try {
    const p = await staff.newPage();
    // 1. The act's page: all to Ann, then split 50/30/20, with the total checked as it's typed.
    await p.goto(`/artists/${act.id}`);
    const card = p.getByTestId("pay-split");
    await expect(card.getByTestId("pay-split-now")).toHaveText(`All to Ann Split${tag}`);
    await card.getByText("Change how pay is split").click();
    const split = card.getByLabel("Split by percentage");
    await hydrated(split);
    await split.check();
    await card.getByLabel(`Ann Split${tag}'s share (%)`).fill("50");
    await card.getByLabel(`Ben Split${tag}'s share (%)`).fill("30");
    await card.getByLabel(`Cat Split${tag}'s share (%)`).fill("10");
    await expect(card.getByTestId("split-total")).toHaveText("Total 90%: needs to be 100%");
    await card.getByLabel(`Cat Split${tag}'s share (%)`).fill("20");
    await expect(card.getByTestId("split-total")).toHaveText("Total 100%");
    await card.getByRole("button", { name: "Save split" }).click();
    await expect(card.getByRole("status")).toContainText("pay is now split", { timeout: 15_000 });
    await expect(card.getByTestId("pay-split-now")).toHaveText(`Split by percentage: Ann Split${tag} 50%, Ben Split${tag} 30%, Cat Split${tag} 20%`);

    // 2. The gig Dee stands in on: she has Cat's 20%.
    await p.goto(`/bookings/${gigs[1].id}`);
    const gigCard = p.getByTestId("gig-pay-split");
    await expect(gigCard.getByTestId("split-shares")).toContainText(`Dee Dep${tag}`);
    await expect(gigCard.getByTestId("split-shares")).toContainText(`Standing in for Cat Split${tag}`);
    await expect(gigCard.getByTestId("split-shares")).toContainText("20%£60.00");

    // 3. The pay run: make the week's invoices, then one line per person.
    await p.goto(`/payments/run?week=${week}`);
    const gaps = p.getByTestId("run-gaps");
    for (let left = 2; left > 0; left--) {
      const make = gaps.getByRole("button", { name: "Make invoice" }).first();
      await hydrated(make);
      await make.click();
      await expect(gaps.locator("li")).toHaveCount(left - 1, { timeout: 15_000 });
    }
    expect(await db().actInvoice.count({ where: { liveBookingId: { in: gigs.map((g) => g.id) } } })).toBe(6);
    await expect(row(p, `Ann Split${tag}`).getByTestId("pay-amount")).toContainText("£300.00");
    await expect(row(p, `Ben Split${tag}`).getByTestId("pay-amount")).toContainText("£180.00");
    await expect(row(p, `Cat Split${tag}`).getByTestId("pay-amount")).toContainText("£60.00");
    await expect(row(p, `Dee Dep${tag}`).getByTestId("pay-amount")).toContainText("£60.00");
    await expect(p.getByTestId("run-progress")).toHaveText("0 of 4 paid · £0.00 of £600.00");

    // Pay Ben alone.
    const ben$ = row(p, `Ben Split${tag}`);
    const paid = ben$.getByRole("button", { name: "Paid", exact: true });
    await hydrated(paid);
    await paid.click();
    await expect(ben$.getByTestId("pay-paid")).toBeVisible({ timeout: 15_000 });
    await expect(p.getByTestId("run-progress")).toHaveText("1 of 4 paid · £180.00 of £600.00");
    const out = await db().payment.findMany({ where: { bookingId: { in: gigs.map((g) => g.id) }, direction: "OUT" } });
    expect(out.map((x) => x.amountMinor)).toEqual([9_000, 9_000]);
  } finally {
    await staff.close();
  }

  // 4. Ben sees his own share of a gig, never the band's fee or anyone else's share.
  await signIn(page, ben.email, ben.password);
  await expect(page).toHaveURL(/\/app$/, { timeout: 20_000 });
  await page.goto(`/app/gigs/${gigs[1].id}`);
  await expect(page.getByText("Your share")).toBeVisible();
  await expect(page.getByText("£90.00")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("£300.00");
  await expect(page.locator("body")).not.toContainText("£150.00");
  await page.goto("/app/invoices");
  await expect(page.getByText(/pay is split between the band/)).toBeVisible();
  await expect(page.getByRole("link", { name: /SB-\d+/ })).toHaveCount(2);
});
