"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, requireOwner, requireStaff } from "@/lib/auth";
import { cardPaymentsReady, ensurePayLink, loadPayLink, onboardingLink, payUrl } from "@/lib/card-payments";
import { getSettings, logActivity, prisma } from "@/lib/db";
import { FormError, handleForm, str, type FormState } from "@/lib/forms";
import { messageFor } from "@/lib/message-templates";
import { isEmail, sendEmail } from "@/lib/messaging";
import { formatMoney } from "@/lib/money";
import { allocate, checkoutParams, isPayKind, PAY_KIND_LABELS } from "@/lib/pay-links";
import { secureEventQuietly } from "@/lib/secure-event";
import { stripe, stripeConfigured, StripeError } from "@/lib/stripe";

// Card payments: an admin connects the agency's own Stripe account (Settings > Card payments),
// staff send "Pay now" links for a booking's or an event's deposit or balance, and the venue or
// customer pays on the public /pay/<token> page.

const stripeProblem = (e: unknown, what: string) => {
  if (e instanceof StripeError) return new FormError(`Stripe couldn't ${what}: ${e.message}`);
  return e;
};

/** Make the agency's Stripe account the first time, then send the admin to Stripe to set it up. */
export async function connectStripe(_: FormState): Promise<FormState> {
  let url = "";
  const res = await handleForm(async () => {
    const user = await requireAdmin();
    if (!(await stripeConfigured())) throw new FormError("Card payments aren't switched on for Gigsaw yet. Please try again later.");
    const agency = await prisma.agency.findUniqueOrThrow({ where: { id: user.agencyId } });
    let account = agency.stripeAccountId;
    try {
      if (!account) {
        const settings = await getSettings(agency.id);
        const made = await stripe<{ id: string }>("POST", "accounts", {
          type: "standard",
          email: settings.agencyEmail || user.email,
          business_profile: { name: settings.agencyName || agency.name },
          metadata: { agencyId: agency.id },
        });
        account = made.id;
        await prisma.agency.update({ where: { id: agency.id }, data: { stripeAccountId: account, stripeChargesEnabled: false, stripeDetailsDone: false } });
        await logActivity(user, "SETTINGS", agency.id, "connected a Stripe account", account);
      }
      url = await onboardingLink(account);
    } catch (e) {
      throw stripeProblem(e, "start the setup");
    }
  });
  if (res?.error) return res;
  redirect(url);
}

/**
 * Stop taking card payments through Gigsaw. The Stripe account is the agency's own, so it stays
 * as it is in Stripe; Gigsaw just forgets it. Links already sent stop offering card payment.
 */
export async function disconnectStripe() {
  const user = await requireAdmin();
  const agency = await prisma.agency.findUniqueOrThrow({ where: { id: user.agencyId } });
  if (!agency.stripeAccountId) return;
  await prisma.agency.update({ where: { id: agency.id }, data: { stripeAccountId: null, stripeChargesEnabled: false, stripeDetailsDone: false } });
  await logActivity(user, "SETTINGS", agency.id, "disconnected Stripe", agency.stripeAccountId);
  revalidatePath("/", "layout");
}

/** Make the "Pay now" link for a booking's or an event's deposit or balance. */
export async function makePayLink(target: "booking" | "event", id: string, kind: string, _: FormState): Promise<FormState> {
  const user = await requireStaff();
  return handleForm(async () => {
    if (!isPayKind(kind)) throw new FormError("Unknown payment");
    if (!(await cardPaymentsReady(user.agency!))) throw new FormError("Connect Stripe in Settings, Card payments first.");
    if (target === "booking") {
      const b = await prisma.booking.findFirst({ where: { id, agencyId: user.agencyId }, select: { id: true } });
      if (!b) throw new FormError("Booking not found");
      await ensurePayLink(user.agencyId, { bookingId: b.id }, kind);
      await logActivity(user, "BOOKING", b.id, "made a card payment link", PAY_KIND_LABELS[kind].toLowerCase());
    } else {
      const e = await prisma.event.findFirst({ where: { id, agencyId: user.agencyId }, select: { id: true } });
      if (!e) throw new FormError("Wedding or event not found");
      await ensurePayLink(user.agencyId, { eventId: e.id }, kind);
      await logActivity(user, "EVENT", e.id, "made a card payment link", PAY_KIND_LABELS[kind].toLowerCase());
    }
    revalidatePath(target === "booking" ? `/bookings/${id}` : `/events/${id}`);
    return { ok: "Payment link ready. Copy it or email it." };
  });
}

/** Email a pay link to the venue or customer, in the business's own wording if it has set one. */
export async function emailPayLink(linkId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireStaff();
  return handleForm(async () => {
    const t = await loadPayLink({ id: linkId });
    if (!t || t.agency.id !== user.agencyId) throw new FormError("Payment link not found");
    const to = str(form, "to");
    if (!isEmail(to)) throw new FormError("Enter the email address to send it to");
    if (!t.open) throw new FormError("This booking is cancelled or archived, so there's nothing to pay.");
    if (!(await cardPaymentsReady(t.agency))) throw new FormError("Connect Stripe in Settings, Card payments first.");
    if (t.dueMinor <= 0) throw new FormError("Nothing left to pay on this one.");
    const amount = formatMoney(t.dueMinor, t.currency);
    const firstName = (t.payer?.email === to ? t.payer.name : "").split(" ")[0];
    const label = PAY_KIND_LABELS[t.kind].toLowerCase();
    const w = messageFor(t.agency.settings?.messageTemplates, "PAY_LINK", { first_name: firstName, what: t.what, amount, business: t.brand });
    if (!w.on) throw new FormError("The payment link email is turned off in Settings, Notifications. Copy the link and send it yourself.");
    const replyTo = user.email || t.agency.settings?.agencyEmail;
    await sendEmail({
      kind: "PAYMENT",
      agencyId: user.agencyId,
      bookingId: t.link.bookingId,
      to,
      replyTo,
      subject: w.subject ?? `${t.what}: ${amount} to pay`,
      email: {
        brand: t.brand,
        title: `Your ${label}: ${amount}`,
        intro: w.intro ?? `Hi${firstName ? ` ${firstName}` : ""}, here's a secure link to pay ${amount} by card for ${t.what}.`,
        rows: [
          ["For", t.what],
          ...(t.reference ? ([["Reference", t.reference]] as [string, string][]) : []),
          [t.kind === "DEPOSIT" ? "Deposit" : "Left to pay", amount],
        ],
        cta: { label: `Pay ${amount}`, url: payUrl(t.link.token) },
        outro: "Payments are taken securely by Stripe. Any questions, just reply to this email.",
      },
    });
    await prisma.payLink.update({ where: { id: t.link.id }, data: { sentAt: new Date() } });
    const [entity, entityId] = t.link.bookingId ? ["BOOKING", t.link.bookingId] : ["EVENT", t.link.eventId!];
    await logActivity(user, entity, entityId, "emailed a card payment link", `${label} ${amount} to ${to}`);
    revalidatePath(t.link.bookingId ? `/bookings/${t.link.bookingId}` : `/events/${t.link.eventId}`);
    return { ok: `Sent to ${to}.` };
  });
}

/**
 * Put a card payment that came in unmatched (see recordCardPayment) against a booking, by its
 * reference: logged as payments on it like any other card payment. Staff, on Payments.
 */
export async function placeCardPayment(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireStaff();
  return handleForm(async () => {
    const card = await prisma.cardPayment.findFirst({ where: { id, agencyId: user.agencyId, status: "UNMATCHED" } });
    if (!card) throw new FormError("That card payment has already been sorted out.");
    const reference = str(form, "reference");
    if (!reference) throw new FormError("Enter the booking reference");
    const b = await prisma.booking.findFirst({
      where: { agencyId: user.agencyId, reference: { equals: reference, mode: "insensitive" } },
      include: { payments: true },
    });
    if (!b) throw new FormError(`There's no booking ${reference}`);
    if (b.currency !== card.currency) throw new FormError(`${b.reference} is in ${b.currency} but the payment was in ${card.currency}.`);
    const kind = isPayKind(card.kind) ? card.kind : "BALANCE";
    const parts = allocate(kind, card.amountMinor, [b]);
    const money = formatMoney(card.amountMinor, card.currency);
    await prisma.$transaction(async (tx) => {
      // Only once, however often it's pressed.
      const claimed = await tx.cardPayment.updateMany({ where: { id: card.id, status: "UNMATCHED" }, data: { status: "MATCHED" } });
      if (!claimed.count) throw new FormError("That card payment has already been sorted out.");
      await tx.payment.createMany({
        data: parts.map((p) => ({
          bookingId: p.bookingId,
          direction: "IN",
          kind: p.kind,
          amountMinor: p.amountMinor,
          currency: card.currency,
          paidAt: card.paidAt,
          note: card.refundedMinor ? `Paid by card, ${formatMoney(card.refundedMinor, card.currency)} refunded in Stripe` : "Paid by card",
          cardPaymentId: card.id,
        })),
      });
    });
    await logActivity(user, "BOOKING", b.id, "payment received", `${money} by card (put on the booking by hand)`);
    // The deposit that books a wedding (src/lib/secure-event.ts).
    await secureEventQuietly(b.eventId);
    revalidatePath("/", "layout");
    return { ok: `${money} is now on ${b.reference}.` };
  });
}

/** Clear an unmatched card payment without putting it on a booking, e.g. it was refunded or sorted out in Stripe. */
export async function dismissCardPayment(id: string, _: FormState): Promise<FormState> {
  const user = await requireStaff();
  return handleForm(async () => {
    const done = await prisma.cardPayment.updateMany({ where: { id, agencyId: user.agencyId, status: "UNMATCHED" }, data: { status: "DISMISSED" } });
    if (!done.count) throw new FormError("That card payment has already been sorted out.");
    await logActivity(user, "SETTINGS", id, "cleared an unmatched card payment");
    revalidatePath("/payments");
    return { ok: "Cleared." };
  });
}

/** Owner area: a card payment Gigsaw couldn't tie to any business, given to the right one so its staff can put it on a booking. */
export async function giveCardPayment(id: string, _: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  return handleForm(async () => {
    const agency = await prisma.agency.findUnique({ where: { id: str(form, "agency") }, select: { id: true, name: true } });
    if (!agency) throw new FormError("Choose a business");
    const done = await prisma.cardPayment.updateMany({ where: { id, agencyId: null, status: "UNMATCHED" }, data: { agencyId: agency.id } });
    if (!done.count) throw new FormError("That card payment has already been sorted out.");
    await logActivity({ id: owner.id, agencyId: agency.id }, "SETTINGS", id, "card payment passed on by Gigsaw", "to put on a booking");
    revalidatePath("/owner/stripe");
    return { ok: `Passed to ${agency.name}. It shows on their Payments page.` };
  });
}

/** Owner area: clear a card payment that doesn't belong to anyone in Gigsaw. */
export async function dismissOwnerCardPayment(id: string, _: FormState): Promise<FormState> {
  await requireOwner();
  return handleForm(async () => {
    const done = await prisma.cardPayment.updateMany({ where: { id, agencyId: null, status: "UNMATCHED" }, data: { status: "DISMISSED" } });
    if (!done.count) throw new FormError("That card payment has already been sorted out.");
    revalidatePath("/owner/stripe");
    return { ok: "Cleared." };
  });
}

/** The venue or customer presses Pay: a Stripe Checkout Session on the agency's own account. No login. */
export async function startCardPayment(token: string, _: FormState): Promise<FormState> {
  let url = "";
  const res = await handleForm(async () => {
    const t = token && token.length >= 20 ? await loadPayLink({ token }) : null;
    if (!t || !t.open) throw new FormError("This link isn't valid any more. Please get in touch with us.");
    if (!(await cardPaymentsReady(t.agency))) throw new FormError(`Card payments aren't available right now. Please get in touch with ${t.brand}.`);
    if (t.dueMinor <= 0) throw new FormError("There's nothing left to pay. Thank you!");
    const page = payUrl(token);
    try {
      const session = await stripe<{ url: string }>(
        "POST",
        "checkout/sessions",
        checkoutParams({
          amountMinor: t.dueMinor,
          currency: t.currency,
          description: `${PAY_KIND_LABELS[t.kind]}: ${t.what}`,
          linkId: t.link.id,
          kind: t.kind,
          agencyId: t.agency.id,
          email: t.payer?.email && isEmail(t.payer.email) ? t.payer.email : null,
          successUrl: `${page}?paid=1`,
          cancelUrl: page,
        }),
        { account: t.agency.stripeAccountId! },
      );
      url = session.url;
    } catch (e) {
      if (e instanceof StripeError) throw new FormError("We couldn't start the payment just now. Please try again in a minute.");
      throw e;
    }
  });
  if (res?.error) return res;
  redirect(url);
}
