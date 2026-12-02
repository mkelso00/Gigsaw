"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { logActivity, prisma } from "@/lib/db";
import { FormError, handleForm, type FormState } from "@/lib/forms";
import { appUrl, sendEmail } from "@/lib/messaging";
import { averageText, readReviewForm, reviewsOpen } from "@/lib/reviews";
import { actsToReview, looksLikeReviewToken } from "@/lib/reviews-server";
import { teamRecipients } from "@/lib/team-alerts";
import { formatDate, localDateKey } from "@/lib/time";

// ---------- The customer's review page (public link, no login) ----------

/**
 * The customer rates the acts from the link in their thank-you email. One review per act: coming back to the page
 * changes it. The team hears the first time, as Settings, Notifications says.
 */
export async function submitReviews(token: string, _: FormState, form: FormData): Promise<FormState> {
  return handleForm(async () => {
    if (!looksLikeReviewToken(token)) throw new FormError("This link isn't valid");
    const e = await prisma.event.findUnique({
      where: { reviewToken: token },
      include: { agency: { include: { settings: true } }, customer: { select: { name: true } } },
    });
    if (!e || e.status !== "ACTIVE" || e.agency.status !== "ACTIVE") throw new FormError("This link isn't valid any more. Please contact us.");
    if (!reviewsOpen(e.date, localDateKey(new Date(), e.timezone))) throw new FormError("You can rate the acts once the day has been.");
    const acts = await actsToReview(e.id);
    const { name, canShare, entries } = readReviewForm(form, acts.map((a) => a.id));
    const first = (await prisma.actReview.count({ where: { eventId: e.id } })) === 0;
    await prisma.$transaction(
      entries.map((r) =>
        prisma.actReview.upsert({
          where: { eventId_artistId: { eventId: e.id, artistId: r.artistId } },
          create: { agencyId: e.agencyId, eventId: e.id, artistId: r.artistId, rating: r.rating, comment: r.comment, name, canShare },
          // A comment staff hid stays hidden if they only change the stars; new words are looked at afresh.
          update: { rating: r.rating, comment: r.comment, name, canShare },
        }),
      ),
    );
    const nameOf = new Map(acts.map((a) => [a.id, a.name]));
    const rows: [string, string][] = entries.map((r) => [nameOf.get(r.artistId) ?? "Act", `${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}${r.comment ? ` "${r.comment}"` : ""}`]);
    await prisma.activity.create({
      data: {
        agencyId: e.agencyId,
        entity: "EVENT",
        entityId: e.id,
        action: first ? "customer rated the acts" : "customer changed their ratings",
        detail: entries.map((r) => `${nameOf.get(r.artistId)}: ${r.rating}/5`).join(", "),
      },
    });
    if (first) {
      const team = await teamRecipients(e.agencyId, "REVIEW", { context: "EVENTS", agent: e.agentId });
      const avg = entries.reduce((t, r) => t + r.rating, 0) / entries.length;
      for (const to of team.emails) {
        await sendEmail({
          kind: "EVENT",
          agencyId: e.agencyId,
          to,
          subject: `${e.name}: rated ${averageText(avg)} out of 5`,
          email: {
            brand: e.agency.settings?.agencyName || e.agency.name,
            title: `${e.customer?.name || name || "The customer"} has rated the acts`,
            intro: `${e.name}, ${formatDate(new Date(`${e.date}T12:00:00Z`), "UTC")}.${canShare ? "" : " They'd rather their comments weren't shown to other customers."}`,
            rows,
            cta: { label: "See the wedding or event", url: `${appUrl()}/events/${e.id}` },
          },
        });
      }
    }
    // The page itself says thank you (and offers the business's review link) once it reloads.
    revalidatePath(`/r/${token}`);
  });
}

// ---------- Staff ----------

/** Hide a comment from proposals (or show it again). Its stars still count towards the act's rating. */
export async function setReviewHidden(reviewId: string, hidden: boolean) {
  const user = await requireStaff();
  const r = await prisma.actReview.findFirst({ where: { id: reviewId, agencyId: user.agencyId }, include: { artist: { select: { name: true } } } });
  if (!r) return;
  await prisma.actReview.update({ where: { id: r.id }, data: { hiddenAt: hidden ? new Date() : null } });
  await logActivity(user, "ARTIST", r.artistId, hidden ? "hid a review comment" : "showed a review comment", `${r.rating}/5`);
  revalidatePath(`/artists/${r.artistId}`);
}
