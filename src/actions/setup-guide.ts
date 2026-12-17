"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createStaffUser, saveSettings } from "@/actions/settings";
import { requireAdmin } from "@/lib/auth";
import { saveLogoFrom } from "@/lib/brand-logo";
import { logActivity, prisma } from "@/lib/db";
import { FormError, handleForm, str, type FormState } from "@/lib/forms";
import { canSkip, readSkipped } from "@/lib/setup-guide";

// The guided setup for a new business (src/lib/setup-guide.ts): the first-sign-in wizard at /welcome, then the
// Getting started checklist. Each wizard step saves and moves on; Skip moves on without saving.

const WIZARD_DONE = "/getting-started?welcome=1";

/** Step 1: the business's name, email, address, time zone and currency, and its logo. */
export async function saveWelcomeBusiness(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireAdmin();
  const res = await handleForm(async () => {
    if (!str(form, "agencyEmail")) throw new FormError("Add your business email: customers' replies come to it");
    const saved = await saveSettings(undefined, form);
    if (saved?.error) return saved;
    await saveLogoFrom(user.agencyId, form);
  });
  if (res?.error) return res;
  redirect("/welcome/bank");
}

/** Step 2: the bank account customers pay into, shown on invoices and proposals. */
export async function saveWelcomeBank(_: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const res = await saveSettings(undefined, form);
  if (res?.error) return res;
  redirect("/welcome/team");
}

/** Step 3: up to three team members, each emailed to set their own password. Then the wizard is done. */
export async function saveWelcomeTeam(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const res = await handleForm(async () => {
    const rows = [0, 1, 2]
      .map((i) => ({ name: str(form, `name${i}`), email: str(form, `email${i}`).toLowerCase(), role: str(form, `role${i}`) === "ADMIN" ? "ADMIN" : "AGENT" }))
      .filter((r) => r.name || r.email);
    for (const r of rows) {
      if (!r.name || !r.email) throw new FormError(`Add both a name and an email for ${r.name || r.email}`);
      // Already added (e.g. the form was sent again after a later row had a problem): leave them be.
      if (await prisma.user.findFirst({ where: { email: r.email, agencyId: admin.agencyId }, select: { id: true } })) continue;
      const one = new FormData();
      one.set("name", r.name);
      one.set("email", r.email);
      one.set("role", r.role);
      const made = await createStaffUser(undefined, one);
      if (made?.error) throw new FormError(`${r.name}: ${made.error}`);
    }
  });
  if (res?.error) return res;
  await finishWizard(admin);
  redirect(WIZARD_DONE);
}

/** Skip the rest of the wizard and go to the checklist. */
export async function skipWelcome() {
  const admin = await requireAdmin();
  await finishWizard(admin);
  redirect(WIZARD_DONE);
}

async function finishWizard(admin: { id: string; agencyId: string }) {
  const { count } = await prisma.settings.updateMany({ where: { agencyId: admin.agencyId, setupWizardDoneAt: null }, data: { setupWizardDoneAt: new Date() } });
  if (count) await logActivity(admin, "SETTINGS", admin.agencyId, "finished the setup wizard");
  revalidatePath("/", "layout");
}

/** Skip an optional checklist step ("It's just me", "Not yet"), or bring it back. */
export async function setSetupStepSkipped(key: string, skip: boolean) {
  const admin = await requireAdmin();
  if (!canSkip(key)) return;
  const s = await prisma.settings.findUnique({ where: { agencyId: admin.agencyId }, select: { setupSkipped: true } });
  const skipped = readSkipped(s?.setupSkipped ?? "");
  if (skip) skipped.add(key);
  else skipped.delete(key);
  await prisma.settings.update({ where: { agencyId: admin.agencyId }, data: { setupSkipped: [...skipped].join(",") } });
  revalidatePath("/", "layout");
}

/** Put the checklist away (it stays under Settings), or bring it back to the dashboard. */
export async function setSetupGuideClosed(closed: boolean) {
  const admin = await requireAdmin();
  await prisma.settings.update({ where: { agencyId: admin.agencyId }, data: { setupClosedAt: closed ? new Date() : null } });
  if (closed) await logActivity(admin, "SETTINGS", admin.agencyId, "put away the Getting started checklist");
  revalidatePath("/", "layout");
  redirect(closed ? "/dashboard" : "/getting-started");
}
