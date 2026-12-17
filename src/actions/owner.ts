"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { hashPassword, requireOwner } from "@/lib/auth";
import { isMonthKey, monthIsOver } from "@/lib/billing";
import { CURRENCIES } from "@/lib/constants";
import { logActivity, prisma } from "@/lib/db";
import { addDemoData } from "@/lib/demo";
import { FormError, handleForm, oneOf, required, str, type FormState } from "@/lib/forms";
import { priceFrom, seatsFrom } from "@/lib/owner-forms";
import { internalUserCounts } from "@/lib/seat-counts";
import { userCharge } from "@/lib/seats";
import { usageForMonth } from "@/lib/usage";
import { clearStripeKeyCache, STRIPE_KEY_NAMES } from "@/lib/stripe-keys";
import { sendWelcome } from "@/lib/welcome";
import { setStaffRole, type StaffRole } from "@/lib/staff-role";
import { env } from "@/server/env";
import { log } from "@/server/log";

/** A password if one was typed, or none ("") when they'll set their own from the welcome email. */
async function optionalPasswordHash(form: FormData) {
  const password = str(form, "password");
  if (!password) return "";
  if (password.length < 8) throw new FormError("Password must be at least 8 characters");
  return hashPassword(password);
}

async function newPasswordHash(form: FormData) {
  const password = required(form, "password", "Password");
  if (password.length < 8) throw new FormError("Password must be at least 8 characters");
  return hashPassword(password);
}

async function emailFree(email: string) {
  if (await prisma.user.findUnique({ where: { email } })) throw new FormError(`${email} already has a Gigsaw login`);
}

/** Create a new customer agency with its first admin login. */
export async function createAgency(_: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  let id = "";
  const res = await handleForm(async () => {
    const name = required(form, "name", "Business name");
    const currency = oneOf(str(form, "billingCurrency"), CURRENCIES, "GBP");
    const pricePerGigMinor = priceFrom(form, currency);
    const adminName = required(form, "adminName", "Admin name");
    const adminEmail = required(form, "adminEmail", "Admin email").toLowerCase();
    await emailFree(adminEmail);
    const passwordHash = await optionalPasswordHash(form);
    if (!passwordHash && !form.get("welcome")) throw new FormError("Set a password, or tick Send a welcome email so they can set their own");

    const { agency, admin } = await prisma.$transaction(async (tx) => {
      const agency = await tx.agency.create({
        data: {
          name,
          pricePerGigMinor,
          ...seatsFrom(form, currency),
          billingCurrency: currency,
          billingEmail: str(form, "billingEmail") || adminEmail,
          ownerNotes: str(form, "ownerNotes"),
        },
      });
      // setupGuideAt: the admin is taken through setup on first sign-in (src/lib/setup-guide.ts).
      await tx.settings.create({
        data: { agencyId: agency.id, agencyName: name, agencyEmail: adminEmail, defaultCurrency: currency, setupGuideAt: new Date() },
      });
      const admin = await tx.user.create({ data: { email: adminEmail, name: adminName, role: "ADMIN", agencyId: agency.id, passwordHash } });
      return { agency, admin };
    });
    if (str(form, "demo") === "on") await addDemoData(prisma, { agencyId: agency.id, leadAgentId: admin.id });
    if (form.get("welcome")) await sendWelcome({ user: admin, business: name });
    await logActivity({ id: owner.id, agencyId: agency.id }, "AGENCY", agency.id, "agency created by Gigsaw", name);
    id = agency.id;
  });
  if (res?.error) return res;
  revalidatePath("/owner", "layout");
  redirect(`/owner/businesses/${id}?created=1`);
}

/** The business's name, status, billing email and notes. How it pays is set in its Plan section (src/actions/owner-plans.ts). */
export async function updateAgency(agencyId: string, _: FormState, form: FormData): Promise<FormState> {
  await requireOwner();
  return handleForm(async () => {
    const name = required(form, "name", "Business name");
    await prisma.agency.update({
      where: { id: agencyId },
      data: {
        name,
        status: str(form, "status") === "SUSPENDED" ? "SUSPENDED" : "ACTIVE",
        billingEmail: str(form, "billingEmail"),
        ownerNotes: str(form, "ownerNotes"),
      },
    });
    await prisma.settings.upsert({ where: { agencyId }, update: { agencyName: name }, create: { agencyId, agencyName: name } });
    revalidatePath("/owner", "layout");
    return { ok: "Business saved." };
  });
}

/** Add another admin to an agency, e.g. a second manager. */
export async function addAgencyAdmin(agencyId: string, _: FormState, form: FormData): Promise<FormState> {
  await requireOwner();
  return handleForm(async () => {
    const email = required(form, "email", "Email").toLowerCase();
    await emailFree(email);
    const agency = await prisma.agency.findUniqueOrThrow({ where: { id: agencyId } });
    const passwordHash = await optionalPasswordHash(form);
    const user = await prisma.user.create({ data: { email, name: required(form, "name", "Name"), role: "ADMIN", agencyId, passwordHash } });
    // With no password typed, the welcome email is how they get in.
    if (!passwordHash || form.get("welcome")) await sendWelcome({ user, business: agency.name });
    revalidatePath(`/owner/businesses/${agencyId}`);
    return { ok: passwordHash ? `${email} can now sign in as an admin.` : `Welcome email sent to ${email}. They'll set their own password.` };
  });
}

/** Make someone in a business an admin or an agent, e.g. so the owner of the business can open Settings. */
export async function setAgencyUserRole(userId: string, role: StaffRole, _: FormState): Promise<FormState> {
  await requireOwner();
  return handleForm(async () => {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { agencyId: true } });
    if (!u.agencyId) throw new FormError("That login isn't in a business.");
    const r = await setStaffRole(u.agencyId, userId, role);
    if ("why" in r) throw new FormError(r.why);
    revalidatePath(`/owner/businesses/${u.agencyId}`);
    return { ok: role === "ADMIN" ? `${r.name} is now an admin and can open Settings.` : `${r.name} is now an agent.` };
  });
}

/** Set a new password for someone who's locked out. Signs them out everywhere. */
export async function resetUserPassword(userId: string, _: FormState, form: FormData): Promise<FormState> {
  await requireOwner();
  return handleForm(async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    await prisma.user.update({ where: { id: userId }, data: { passwordHash: await newPasswordHash(form) } });
    await prisma.session.deleteMany({ where: { userId } });
    return { ok: `New password set for ${user.email}.` };
  });
}

/**
 * Freeze a finished month's bill for every agency that had billable gigs.
 * Statements already marked paid are left alone; unpaid ones are recalculated.
 */
export async function issueStatements(month: string, _: FormState): Promise<FormState> {
  await requireOwner();
  if (!isMonthKey(month)) return { error: "Unknown month" };
  if (!monthIsOver(month)) return { error: "You can issue statements once the month is over." };
  const usage = await usageForMonth(month);
  // Businesses with billable gigs, or paying for extra internal users.
  // Card-paying businesses are billed by Stripe, so only invoiced ones get statements.
  const agencies = await prisma.agency.findMany({
    where: { billingMode: "INVOICE", OR: [{ id: { in: [...usage.keys()] } }, { status: "ACTIVE", extraUserYearlyMinor: { gt: 0 } }] },
  });
  const users = await internalUserCounts(agencies.map((a) => a.id));
  let issued = 0;
  let skipped = 0;
  for (const a of agencies) {
    const u = usage.get(a.id) ?? { count: 0, references: [] };
    const seats = userCharge(a, users.get(a.id) ?? 0);
    if (!u.count && !seats.monthlyMinor) continue;
    const existing = await prisma.billingStatement.findUnique({ where: { agencyId_month: { agencyId: a.id, month } } });
    if (existing?.status === "PAID") {
      skipped++;
      continue;
    }
    const data = {
      gigCount: u.count,
      pricePerGigMinor: a.pricePerGigMinor,
      extraUsers: seats.extra,
      userChargeMinor: seats.monthlyMinor,
      amountMinor: u.count * a.pricePerGigMinor + seats.monthlyMinor,
      currency: a.billingCurrency,
      references: u.references.join(", "),
      issuedAt: new Date(),
    };
    await prisma.billingStatement.upsert({
      where: { agencyId_month: { agencyId: a.id, month } },
      update: data,
      create: { ...data, agencyId: a.id, month },
    });
    issued++;
  }
  revalidatePath("/owner", "layout");
  if (!issued && !skipped) return { ok: "Nothing to bill that month: no billable bookings or extra internal users." };
  return { ok: `Issued ${issued} statement(s).${skipped ? ` ${skipped} already paid, left as they were.` : ""}` };
}

export async function setStatementPaid(statementId: string, paid: boolean) {
  await requireOwner();
  await prisma.billingStatement.update({ where: { id: statementId }, data: { status: paid ? "PAID" : "ISSUED", paidAt: paid ? new Date() : null } });
  revalidatePath("/owner", "layout");
}

/**
 * Gigsaw's own Stripe keys, pasted in the Owner area. A blank box keeps what's saved; Remove
 * clears it (so the server's environment variable, if any, is used again). Each key is checked
 * for the right shape, and the secret key is tried against Stripe before it's saved.
 */
export async function saveStripeKeys(_: FormState, form: FormData): Promise<FormState> {
  await requireOwner();
  return handleForm(async () => {
    const shapes: Record<keyof typeof STRIPE_KEY_NAMES, [RegExp, string]> = {
      secretKey: [/^(sk|rk)_(live|test)_[A-Za-z0-9]{10,}$/, "The secret key starts with sk_live_ or sk_test_ (or rk_ for a restricted key)."],
      webhookSecret: [/^whsec_[A-Za-z0-9]{10,}$/, "Webhook signing secrets start with whsec_."],
      connectWebhookSecret: [/^whsec_[A-Za-z0-9]{10,}$/, "Webhook signing secrets start with whsec_."],
    };
    for (const k of Object.keys(STRIPE_KEY_NAMES) as (keyof typeof STRIPE_KEY_NAMES)[]) {
      const name = STRIPE_KEY_NAMES[k];
      if (form.get(`${k}Remove`)) {
        await prisma.appSecret.deleteMany({ where: { key: name } });
        continue;
      }
      const value = str(form, k).trim();
      if (!value) continue;
      if (!shapes[k][0].test(value)) throw new FormError(shapes[k][1]);
      if (k === "secretKey") {
        const res = await fetch(`${env().stripeApiBase}/v1/account`, {
          headers: { Authorization: `Bearer ${value}` },
          signal: AbortSignal.timeout(15_000),
        }).catch((e) => {
          log.warn("Couldn't reach Stripe to check a new secret key", { err: e });
          return null;
        });
        if (!res) throw new FormError("Couldn't reach Stripe to check the key. Please try again.");
        if (res.status === 401) throw new FormError("Stripe didn't accept that secret key. Copy it again from Developers, API keys.");
      }
      await prisma.appSecret.upsert({ where: { key: name }, create: { key: name, value }, update: { value } });
    }
    clearStripeKeyCache();
    revalidatePath("/owner/stripe");
    return { ok: "Saved. Stripe will use these keys straight away." };
  });
}

/** Send someone's welcome email again, with a fresh set-your-password link. */
export async function resendWelcome(userId: string) {
  const owner = await requireOwner();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { agency: { select: { name: true } } } });
  await sendWelcome({ user, business: user.agency?.name ?? "Gigsaw" });
  await logActivity({ id: owner.id, agencyId: user.agencyId }, "USER", user.id, "welcome email sent again", user.email);
  revalidatePath(`/owner/businesses/${user.agencyId}`);
}
