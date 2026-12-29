import { expect, test, type Page } from "@playwright/test";
import { createAct, someFutureDay, stamp } from "./support/data";
import { expectAfterSave, follow, hydrated, linkFromCopyField, pickFromCombobox } from "./support/ui";

/** Draw a short squiggle in the signature box, as a customer would with a mouse. */
async function drawSignature(page: Page) {
  const pad = page.getByRole("img", { name: /Signature box/ });
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  if (!box) throw new Error("The signature box isn't on screen");
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 40, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 40 + i * 18, y + (i % 2 ? -20 : 20), { steps: 3 });
  await page.mouse.up();
}

test("a lead added by hand becomes a signed proposal and a locked-in wedding", async ({ page, browser }) => {
  test.slow(); // the longest journey: lead, proposal, customer signing, wedding page
  const leadName = stamp("E2E Lead Hannah");
  const email = `${leadName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}@e2e.gigsaw.invalid`;
  const act = await createAct(stamp("E2E Proposal Band"));

  // Add the lead by hand.
  await page.goto("/dashboard");
  await follow(page, page.getByRole("link", { name: "Leads & proposals" }), page.getByRole("heading", { level: 1, name: "Leads & proposals" }));
  await follow(page, page.getByRole("link", { name: "Add lead" }), page.getByRole("heading", { level: 1, name: "Add a lead" }));
  const addLead = page.getByRole("button", { name: "Add lead" });
  await hydrated(addLead);
  // The quick New booking pop-up is in the page too, so look only inside this form.
  const form = page.locator("form").filter({ has: addLead });
  await form.getByLabel("Name", { exact: true }).fill(leadName);
  await form.getByRole("textbox", { name: /^Email/ }).fill(email);
  await form.getByLabel("Type of event").selectOption({ label: "Wedding" });
  await form.getByLabel(/^Date/).fill(someFutureDay());
  await form.getByLabel("Start time").fill("19:00");
  await form.getByLabel("Finish time").fill("23:30");
  await form.getByLabel("Venue or town").fill("Home Farm, near York");
  await addLead.click();

  // It's in the list of new leads: turn it into a proposal.
  await expect(page).toHaveURL(/\/enquiries$/, { timeout: 20_000 });
  const lead = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: leadName }) });
  await expect(lead).toBeVisible();
  const turn = lead.getByRole("button", { name: "Turn into a proposal" });
  await hydrated(turn);
  await turn.click();

  // The proposal editor, with a line already made from the lead's date and times: fill it in.
  await expect(page).toHaveURL(/\/quotes\/[^/]+\/edit$/, { timeout: 20_000 });
  const save = page.getByRole("button", { name: "Save proposal" });
  await hydrated(save);
  const editor = page.locator("form").filter({ has: save });
  await expect(editor.getByLabel("Date, line 1")).not.toHaveValue("");
  await pickFromCombobox(page, editor.getByLabel("Act", { exact: true }), act.name);
  await editor.getByLabel("What they do, line 1").fill("Evening band");
  await editor.getByLabel("Arrive, line 1").fill("17:30");
  await editor.getByLabel("Price, line 1").fill("1500");
  await editor.getByLabel("Act's fee, line 1").fill("1100");
  await editor.getByLabel("VAT, line 1").fill("20");
  // A wedding: the deposit is the business's share plus VAT (left blank, it's the usual one, shown as the
  // placeholder), and the couple choose how to pay the balance.
  await expect(editor.getByTestId("proposal-deposit")).toHaveValue("");
  await expect(editor.getByTestId("proposal-deposit")).toHaveAttribute("placeholder", "480.00");
  const cashBox = editor.getByRole("checkbox", { name: /Offer: Cash balance \(no VAT\)/ });
  const transferBox = editor.getByRole("checkbox", { name: /Offer: Bank transfer balance \(\+20% VAT\)/ });
  await expect(cashBox).toBeChecked();
  await expect(transferBox).toBeChecked();
  await expect(editor.getByTestId("pay-options")).toContainText("Balance £1,320.00, £1,800.00 in all");
  // Offer only the bank transfer balance here (the cash one is the couple's choice in proposal-pay.spec.ts).
  await cashBox.uncheck();
  // A wedding proposal is the couple's contract, so it needs terms.
  await editor.getByLabel("Terms").fill("1. The deposit secures your date.\n2. The balance is due 3 months before the wedding.");
  await save.click();

  // The proposal's page: get a link to send ourselves.
  await expect(page).toHaveURL(/\/quotes\/[^/]+$/, { timeout: 20_000 });
  const proposalUrl = page.url();
  const getLink = page.getByRole("button", { name: "Get a link to send yourself" });
  await hydrated(getLink);
  await getLink.click();
  // The outcome is the link box. (The "Your link is ready" note is lost when the app's watchdog
  // reloads a page Next didn't redraw, so it isn't waited for.)
  const customerLink = await linkFromCopyField(page, "/q/");

  // The customer opens it, with no login, signs and approves.
  const customer = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const c = await customer.newPage();
    await c.goto(customerLink);
    await expect(c.getByRole("heading", { name: "Sign and approve your proposal" })).toBeVisible();
    // The header never shows a broken image: the business's logo, or its name.
    const headerImg = c.locator("header img");
    if (await headerImg.count()) expect(await headerImg.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
    else await expect(c.locator("header")).not.toBeEmpty();
    // The opening message thanks them, by first name.
    await expect(c.getByTestId("proposal-welcome")).toContainText(`Hi ${leadName.split(" ")[0]},`);
    await expect(c.getByTestId("proposal-welcome")).toContainText("Thank you so much for thinking of");
    await expect(c.getByText(act.name)).toBeVisible();
    await expect(c.getByText("Evening band")).toBeVisible();
    const sign = c.getByRole("button", { name: "Sign and approve" });
    await hydrated(sign);
    await expect(c.getByLabel("Your full name")).toHaveValue(leadName);
    await expect(c.getByTestId("proposal-terms")).toContainText("The balance is due 3 months before the wedding.");
    // The deposit leads, then the one way to pay the balance offered: no choice to make, so no radio buttons.
    await expect(c.getByTestId("customer-deposit")).toHaveText("£480.00");
    await expect(c.getByTestId("balance-TRANSFER")).toHaveText("£1,320.00");
    await expect(c.getByTestId("balance-CASH")).toHaveCount(0);
    await expect(c.getByRole("radio")).toHaveCount(0);
    await expect(c.getByText("Act's fee")).toHaveCount(0);
    await expect(c.getByTestId("pay-promise")).toHaveText("I'll pay the deposit of £480.00 now, and the balance of £1,320.00 by bank transfer");
    await drawSignature(c);
    await expect(c.getByText("Signature added.")).toBeVisible();
    await c.getByRole("checkbox", { name: /I accept this proposal/ }).check();
    await sign.click();
    // Held for them until the deposit is in.
    await expectAfterSave(c, c.getByText("Thanks for accepting"), 15_000);
    await expect(c.getByText(/The next step is your deposit of £480\.00/)).toBeVisible();
  } finally {
    await customer.close();
  }

  // The agency's proposal page shows it signed, and leads to the wedding.
  await page.goto(proposalUrl);
  await expect(page.getByText(`Signed and approved by ${leadName}`)).toBeVisible();
  // Just accepted: called out the first time it's opened, which also stops it being flagged as new. No button to press.
  await expect(page.getByTestId("new-accepted")).toContainText("Just accepted");
  await follow(page, page.getByRole("link", { name: "Open the event" }), page.getByText("It's locked in: no separate contract needed."));
  await expect(page).toHaveURL(/\/events\/[^/]+$/);
  // The checklist ticked "Proposal or contract signed" by itself.
  await expect(page.getByRole("button", { name: 'Mark "Proposal or contract signed" as not done' })).toBeVisible();

  // Its proposal is under step 3, Accepted, no longer marked new now it's been opened.
  await follow(page, page.getByRole("link", { name: "Leads & proposals" }), page.getByRole("heading", { level: 1, name: "Leads & proposals" }));
  const steps = page.getByTestId("lead-steps");
  await steps.getByRole("link", { name: /Accepted/ }).click();
  await expect(page).toHaveURL(/view=accepted/);
  await expect(steps.getByRole("link", { name: /Accepted/ })).toHaveAttribute("aria-current", "page");
  const row = page.getByRole("link", { name: new RegExp(leadName) }).first();
  await expect(row).toBeVisible();
  await expect(steps.getByText(/\d+ new/)).toHaveCount(0);
});
