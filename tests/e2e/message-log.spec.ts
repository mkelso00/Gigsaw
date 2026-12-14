import { expect, test } from "@playwright/test";
import { db, seededAgency, stamp } from "./support/data";

// Offer emails go out from Gigsaw's own email service, so they never reach the business's sent folder. The message
// log is the record: find the offers from the last 2 days, read them in full, and download them as a spreadsheet.

test("message log: the last 2 days' booking offers, in full, and as a spreadsheet", async ({ page }) => {
  const agency = await seededAgency();
  const act = stamp("E2E Log Act");
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
  const base = { agencyId: agency.agencyId, kind: "BOOKING_CHANGE", status: "SENT", provider: "resend" };
  await db().message.createMany({
    data: [
      {
        ...base,
        channel: "EMAIL",
        to: "recent@acts.test",
        subject: `Booking offer: ${act} at The Crown`,
        body: `Hi, ${act} at The Crown, Leeds\n19:00 to 23:00`,
        createdAt: hoursAgo(3),
      },
      {
        ...base,
        channel: "SMS",
        to: "07700900123",
        subject: "",
        body: `Suave: booking offer for ${act}, The Swan. Accept or decline`,
        createdAt: hoursAgo(30),
      },
      { ...base, channel: "EMAIL", to: "old@acts.test", subject: `Booking offer: ${act} at The Bell`, body: `${act} at The Bell`, createdAt: hoursAgo(24 * 4) },
    ],
  });

  await page.goto(`/settings/notifications/log?days=2&kind=BOOKING_CHANGE&q=${encodeURIComponent(act)}&open=1`);
  const rows = page.getByTestId("message-row");
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId("message-log-count")).toHaveText("2 messages match.");
  // Full text showing straight away, so it can be read down the page.
  await expect(rows.first()).toContainText("The Crown, Leeds");
  await expect(rows.nth(1)).toContainText("Text to 07700900123");
  await expect(page.getByText("old@acts.test")).toHaveCount(0);

  // Wider: the last 7 days brings in the older one too.
  await page.getByLabel("When").selectOption("7");
  await page.getByRole("button", { name: "Show messages" }).click();
  await expect(rows).toHaveCount(3);

  const download = await page.request.get(`/api/export/messages?days=2&q=${encodeURIComponent(act)}`);
  expect(download.status()).toBe(200);
  expect(download.headers()["content-type"]).toContain("text/csv");
  const csv = await download.text();
  expect(csv).toContain("Date,Time,Type,Sent by,To,Subject,Message,Status,Error");
  expect(csv).toContain("recent@acts.test");
  expect(csv).toContain("07700900123");
  expect(csv).not.toContain("old@acts.test");
});
