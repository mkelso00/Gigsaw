"use server";

import { redirect } from "next/navigation";
import { createSession, hashPassword } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { addDemoData } from "@/lib/demo";
import { FormError, handleForm, required, str, type FormState } from "@/lib/forms";
import { PROVIDERS } from "@/lib/oauth";
import { clearPendingSignup, pendingSignup, userByEmail } from "@/lib/oauth-flow";
import { loadCatalogue } from "@/lib/plan-store";
import { choosablePlans, featuredPlan, findPlan } from "@/lib/plans";

const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

/** A new business signs up from the website: its account, its first admin, and a free trial. */
export async function signUp(_: FormState, form: FormData): Promise<FormState> {
  const res = await handleForm(async () => {
    if (str(form, "company_site")) return; // a hidden field only bots fill in
    const name = required(form, "business", "Business name");
    const adminName = required(form, "name", "Your name");
    // Signed up with Google or Microsoft: the email is the one they confirmed, and no password is needed.
    const linked = await pendingSignup();
    const email = linked ? linked.email : required(form, "email", "Email").toLowerCase();
    if (!isEmail(email)) throw new FormError("Check your email address");
    const password = str(form, "password");
    if (!linked && password.length < 8) throw new FormError("Choose a password of at least 8 characters");
    if (await userByEmail(email)) throw new FormError("That email already has a Gigsaw login. Sign in instead.");
    if (linked && (await prisma.linkedAccount.findFirst({ where: { provider: PROVIDERS[linked.provider].db, subject: linked.subject } }))) {
      throw new FormError(`That ${PROVIDERS[linked.provider].label} account already has a Gigsaw login. Sign in instead.`);
    }
    if (str(form, "terms") !== "on") throw new FormError("Please agree to the terms to carry on");
    const catalogue = await loadCatalogue();
    const plan = findPlan(choosablePlans(catalogue.plans), str(form, "plan")) ?? featuredPlan(catalogue.plans);
    if (!plan) throw new FormError("Sign-up isn't open just now. Please get in touch.");
    const interval = str(form, "interval") === "year" ? "year" : "month";
    const passwordHash = linked ? "" : await hashPassword(password);

    const admin = await prisma.$transaction(async (tx) => {
      const agency = await tx.agency.create({
        data: {
          name,
          billingMode: "STRIPE",
          plan: plan.key,
          billingInterval: interval,
          trialEndsAt: new Date(Date.now() + catalogue.trialDays * 86_400_000),
          subscriptionStatus: "NONE",
          includedUsers: plan.includedUsers,
          extraUserYearlyMinor: catalogue.extraUserYearlyMinor,
          billingEmail: email,
        },
      });
      // setupGuideAt: they're taken through setup straight away (src/lib/setup-guide.ts).
      await tx.settings.create({ data: { agencyId: agency.id, agencyName: name, agencyEmail: email, setupGuideAt: new Date() } });
      return tx.user.create({
        data: {
          email,
          name: adminName,
          role: "ADMIN",
          agencyId: agency.id,
          passwordHash,
          phone: str(form, "phone"),
          linkedAccounts: linked
            ? { create: { provider: PROVIDERS[linked.provider].db, subject: linked.subject, email: linked.email, lastUsedAt: new Date() } }
            : undefined,
        },
      });
    });
    if (linked) await clearPendingSignup();
    if (str(form, "demo") === "on") await addDemoData(prisma, { agencyId: admin.agencyId!, leadAgentId: admin.id });
    await prisma.activity.create({
      data: {
        userId: admin.id,
        agencyId: admin.agencyId,
        entity: "AGENCY",
        entityId: admin.agencyId!,
        action: "signed up",
        detail: `${plan.name}, ${interval}ly trial`,
      },
    });
    await createSession(admin.id);
  });
  if (res?.error) return res;
  redirect("/welcome");
}
