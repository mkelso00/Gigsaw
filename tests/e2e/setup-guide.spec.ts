import { expect, test } from "@playwright/test";
import { db, stamp } from "./support/data";
import { hydrated, signIn } from "./support/ui";

// Guided setup for a new business (src/lib/setup-guide.ts): Gigsaw adds the business in the Owner area, its admin
// signs in and is taken through the three-step wizard, then works from the Getting started checklist. The owner sees
// how far they've got.

test("a new business's admin is guided through setup, and the owner sees their progress", async ({ page, browser }) => {
  const business = stamp("E2E Setup Agency");
  const adminEmail = `setup-${Date.now().toString(36)}@gigsaw.test`;

  // 1. The owner adds the business, with a password so the admin can sign in straight away.
  await page.goto("/owner/businesses/new");
  const create = page.getByRole("button", { name: "Create business" });
  await hydrated(create);
  await page.getByLabel("Business name").fill(business);
  await page.getByLabel("Name", { exact: true }).fill("Sam Setup");
  await page.getByLabel("Email", { exact: true }).fill(adminEmail);
  await page.getByRole("textbox", { name: /^Password/ }).fill("setup-pass-123");
  await page.getByLabel(/Send a welcome email/).uncheck();
  await create.click();
  await expect(page).toHaveURL(/\/owner\/businesses\/[^/?]+\?created=1/, { timeout: 20_000 });
  const ownerSetup = page.getByTestId("owner-setup");
  await expect(ownerSetup).toContainText("0 of 9 done");
  const businessUrl = page.url().split("?")[0];

  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const p = await ctx.newPage();
    // 2. First sign-in goes to the wizard, not the dashboard; trying the app sends them back to it.
    await signIn(p, adminEmail, "setup-pass-123");
    await expect(p).toHaveURL(/\/welcome$/, { timeout: 20_000 });
    await p.goto("/bookings");
    await expect(p).toHaveURL(/\/welcome$/);

    // Step 1: the business email is filled in from their login; add the address.
    const next = p.getByRole("button", { name: "Save and continue" });
    await hydrated(next);
    await expect(p.getByLabel("Business email")).toHaveValue(adminEmail);
    await p.getByLabel("Address").fill("1 Test Street\nManchester M1 1AA");
    await next.click();

    // Step 2: bank details.
    await expect(p).toHaveURL(/\/welcome\/bank$/, { timeout: 20_000 });
    await hydrated(p.getByRole("button", { name: "Save and continue" }));
    await p.getByLabel("Sort code").fill("12-34-56");
    await p.getByLabel("Account number").fill("12345678");
    await p.getByRole("button", { name: "Save and continue" }).click();

    // Step 3: nobody else yet, so Finish with the rows empty.
    await expect(p).toHaveURL(/\/welcome\/team$/, { timeout: 20_000 });
    const finish = p.getByRole("button", { name: "Finish" });
    await hydrated(finish);
    await finish.click();

    // 3. The checklist: what the wizard covered is ticked off already.
    await expect(p).toHaveURL(/\/getting-started\?welcome=1/, { timeout: 20_000 });
    await expect(p.getByTestId("welcome-done")).toBeVisible();
    await expect(p.getByTestId("setup-step-business")).toHaveAttribute("data-state", "done");
    await expect(p.getByTestId("setup-step-bank")).toHaveAttribute("data-state", "done");
    await expect(p.getByTestId("setup-step-acts")).toHaveAttribute("data-state", "todo");
    // Just them: skip the team step.
    await p.getByTestId("setup-step-team").getByRole("button", { name: "It's just me" }).click();
    await expect(p.getByTestId("setup-step-team")).toHaveAttribute("data-state", "skipped", { timeout: 15_000 });

    // 4. Adding an act ticks off its step by itself.
    const agency = await db().agency.findFirstOrThrow({ where: { name: business }, select: { id: true } });
    await db().artist.create({ data: { agencyId: agency.id, name: stamp("E2E Setup Act") } });
    await p.goto("/getting-started");
    await expect(p.getByTestId("setup-step-acts")).toHaveAttribute("data-state", "done");

    // 5. The dashboard shows progress, until the list is hidden.
    await p.goto("/dashboard");
    await expect(p.getByTestId("setup-banner")).toContainText("4 of 9 done");
    await expect(p.getByTestId("setup-banner")).toContainText("Next: Your logo");
    await p.goto("/getting-started");
    const close = p.getByTestId("close-setup");
    await hydrated(close);
    await close.click();
    await expect(p).toHaveURL(/\/dashboard$/, { timeout: 20_000 });
    await expect(p.getByTestId("setup-banner")).toHaveCount(0);
  } finally {
    await ctx.close();
  }

  // 6. The owner sees how far they've got.
  await page.goto(businessUrl);
  await expect(page.getByTestId("owner-setup")).toContainText("4 of 9 done");
});

test("businesses set up before the guide never see it", async ({ page }) => {
  // The seeded business: straight to the dashboard, no banner, and /welcome sends them on.
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Hello");
  await expect(page.getByTestId("setup-banner")).toHaveCount(0);
  await page.goto("/welcome");
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 20_000 });
});
