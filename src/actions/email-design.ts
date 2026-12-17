"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { saveLogoFrom } from "@/lib/brand-logo";
import { logActivity, prisma } from "@/lib/db";
import { isHexColour, parseSteps, readEmailDesign, websiteUrl, type EmailDesign } from "@/lib/email-design";
import { sampleEnquiryEmail } from "@/lib/email-design-sample";
import { FormError, handleForm, str, type FormState } from "@/lib/forms";
import { sendEmail } from "@/lib/messaging";

// Settings → Email design: the colours, logo and footer details on every email the business sends,
// and the enquiry reply's "What happens next".

export async function saveEmailDesign(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireAdmin();
  const agencyId = user.agencyId!;
  return handleForm(async () => {
    const header = str(form, "header").toLowerCase();
    const accent = str(form, "accent").toLowerCase();
    if (!isHexColour(header) || !isHexColour(accent)) throw new FormError("Choose a header colour and an accent colour");
    const typedSite = str(form, "website");
    const website = websiteUrl(typedSite);
    if (typedSite && !website) throw new FormError("Check the website address, e.g. yourbusiness.co.uk");
    const phone = str(form, "phone").replace(/\s+/g, " ").slice(0, 40);
    if (phone && !/^[0-9+()\-. ]{7,}$/.test(phone)) throw new FormError("Check the phone number");
    const design: EmailDesign = {
      header,
      accent,
      website,
      phone,
      buttonLabel: str(form, "buttonLabel").replace(/\s+/g, " ").slice(0, 40),
      steps: parseSteps(str(form, "steps")),
    };

    // The logo: a new one replaces the old; ticking Remove takes it away.
    if (!(await saveLogoFrom(agencyId, form)) && str(form, "logoRemove") === "on") await prisma.brandLogo.deleteMany({ where: { agencyId } });

    await prisma.settings.update({ where: { agencyId }, data: { emailDesign: design } });
    await logActivity(user, "SETTINGS", agencyId, "updated the email design");
    revalidatePath("/settings/email-design");
    return { ok: "Saved. Every email you send now uses this look." };
  });
}

/** Send the signed-in admin a sample enquiry reply in the saved design. */
export async function sendTestEmail(_: FormState): Promise<FormState> {
  const user = await requireAdmin();
  return handleForm(async () => {
    const s = await prisma.settings.findUniqueOrThrow({ where: { agencyId: user.agencyId! }, include: { agency: { select: { name: true } } } });
    const business = s.agencyName || s.agency.name;
    const status = await sendEmail({
      kind: "ENQUIRY",
      agencyId: user.agencyId!,
      to: user.email,
      replyTo: s.agencyEmail,
      subject: `Test: how your enquiry reply looks`,
      email: sampleEnquiryEmail(business, readEmailDesign(s.emailDesign)),
    });
    if (status === "SKIPPED") throw new FormError("Couldn't send to your login email address");
    return { ok: status === "SENT" ? `Test sent to ${user.email}.` : `Test made, but email isn't set up here, so it wasn't sent.` };
  });
}
