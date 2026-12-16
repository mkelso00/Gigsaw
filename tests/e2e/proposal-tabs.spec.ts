import { expect, test } from "@playwright/test";

// Leads & proposals is one simple path: 1 New enquiries → 2 Proposals out → 3 Accepted, with Not going ahead and
// All leads beside it. Old addresses (the earlier tabs) still land on the right step.
test("Leads & proposals: three steps in order, with counts, and old links still work", async ({ page }) => {
  await page.goto("/enquiries");
  const steps = page.getByTestId("lead-steps");
  for (const [i, name] of ["New enquiries", "Proposals out", "Accepted"].entries()) {
    await expect(steps.getByRole("link", { name: new RegExp(`^${i + 1} ${name} \\d+`) })).toBeVisible();
  }
  await expect(steps.getByRole("link", { name: "Not going ahead" })).toBeVisible();
  await expect(steps.getByRole("link", { name: "All leads" })).toBeVisible();
  await expect(steps.getByRole("link", { name: /New enquiries/ })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("step-hint")).toContainText("Turn into a proposal");

  await steps.getByRole("link", { name: /Proposals out/ }).click();
  await expect(page).toHaveURL(/view=out/);
  await expect(page.getByTestId("step-hint")).toContainText("wait here for the customer");

  for (const [old, step] of [
    ["/enquiries?view=quotes", /Proposals out/],
    ["/enquiries?view=quotes&status=ACCEPTED", /Accepted/],
    ["/enquiries?view=quotes&status=EXPIRED", /Not going ahead/],
    ["/enquiries?view=contacted", /New enquiries/],
  ] as const) {
    await page.goto(old);
    await expect(steps.getByRole("link", { name: step })).toHaveAttribute("aria-current", "page");
  }
});
