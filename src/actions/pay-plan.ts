"use server";

import { receiptQuietly } from "@/lib/receipts";
import { secureEventQuietly } from "@/lib/secure-event";
import { revalidatePath } from "next/cache";
import { syncActInvoicePaid } from "@/lib/act-invoices";
import { requireStaff } from "@/lib/auth";
import { logActivity, prisma } from "@/lib/db";
import { planAgreedPrice } from "@/lib/agreed-price";
import { FormError, confirmed, handleForm, str, type FormState } from "@/lib/forms";
import { formatMoney, toMinor } from "@/lib/money";
import { DIRECT_NOTE, directSplit, isDirectPlan, isPayPlan, PAY_PLAN_LABELS, vatOnShareFor } from "@/lib/pay-plan";

// A wedding or event's "How the couple pays" (src/lib/pay-plan.ts), and marking an act's part paid
// when the couple paid them straight (cash on the day or bank transfer).

export async function setPayPlan(eventId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireStaff();
  return handleForm(async () => {
    const plan = str(form, "payPlan");
    if (!isPayPlan(plan)) throw new FormError("Choose how the couple pays");
    const e = await prisma.event.findFirst({ where: { id: eventId, agencyId: user.agencyId }, select: { id: true, payPlan: true } });
    if (!e) throw new FormError("Not found");
    if (e.payPlan === plan) return { ok: "Saved." };
    // A cash balance carries no VAT on the acts' fees; every other plan has VAT on the whole sale, as before.
    await prisma.$transaction([
      prisma.event.update({ where: { id: e.id }, data: { payPlan: plan } }),
      prisma.booking.updateMany({ where: { eventId: e.id, agencyId: user.agencyId }, data: { vatOnShare: vatOnShareFor(plan) } }),
    ]);
    await logActivity(user, "EVENT", e.id, "changed how the couple pays", PAY_PLAN_LABELS[plan]);
    revalidatePath(`/events/${e.id}`);
    return { ok: "Saved." };
  });
}

/**
 * The couple paid this act their fee themselves: logged as paid in by the couple and paid out to the act,
 * so neither shows as owed and the act's invoice reads paid. Take it back by removing the two payments
 * on the booking's page.
 */
export async function markPaidDirect(bookingId: string, _: FormState): Promise<FormState> {
  const user = await requireStaff();
  return handleForm(async () => {
    const b = await prisma.booking.findFirst({
      where: { id: bookingId, agencyId: user.agencyId },
      include: { payments: true, event: { select: { id: true, payPlan: true } }, artist: { select: { name: true } } },
    });
    if (!b?.event || !isDirectPlan(b.event.payPlan)) throw new FormError("This act isn't paid direct by the couple");
    const left = directSplit(b).actLeft;
    if (left <= 0) return { ok: "Already paid." };
    const how = b.event.payPlan === "DEPOSIT_CASH" ? "in cash" : "by bank transfer";
    const paidAt = new Date();
    await prisma.$transaction([
      prisma.payment.create({ data: { bookingId: b.id, direction: "IN", kind: "BALANCE", amountMinor: left, paidAt, note: DIRECT_NOTE } }),
      prisma.payment.create({ data: { bookingId: b.id, direction: "OUT", kind: "SETTLEMENT", amountMinor: left, paidAt, note: DIRECT_NOTE } }),
    ]);
    await syncActInvoicePaid([b.id]);
    // Money in from the couple: it may be what books the wedding (src/lib/secure-event.ts).
    const secured = await secureEventQuietly(b.event.id);
    if (!secured.told) await receiptQuietly({ eventId: b.event.id, amountMinor: left, paidTo: b.artist?.name ?? "the act" });
    await logActivity(user, "BOOKING", b.id, `couple paid ${b.artist?.name ?? "the act"} direct ${how}`, formatMoney(left, b.currency));
    revalidatePath(`/events/${b.event.id}`);
    revalidatePath(`/bookings/${b.id}`);
    return { ok: `Marked ${formatMoney(left, b.currency)} paid to ${b.artist?.name ?? "the act"}.` };
  });
}

/**
 * Keep the agreed price (VAT included): the couple pay exactly the total typed, VAT included. The acts' fees stay;
 * each booking's price is set so the VAT comes out of the business's share (src/lib/agreed-price.ts). Asks first,
 * showing the new total, VAT and share.
 */
export async function keepAgreedPrice(eventId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireStaff();
  return handleForm(async () => {
    const e = await prisma.event.findFirst({
      where: { id: eventId, agencyId: user.agencyId },
      select: {
        id: true,
        bookings: {
          select: {
            id: true,
            status: true,
            currency: true,
            feeMinor: true,
            dealType: true,
            artistFeeMinor: true,
            commissionPct: true,
            bookingFeeMinor: true,
            vatPct: true,
            vatOnShare: true,
            reference: true,
          },
        },
      },
    });
    if (!e) throw new FormError("Not found");
    const currency = e.bookings.find((b) => b.status !== "CANCELLED")?.currency ?? "GBP";
    let agreed: number;
    try {
      agreed = toMinor(str(form, "agreedTotal"), currency);
    } catch {
      throw new FormError("Check the agreed total");
    }
    const plan = planAgreedPrice(e.bookings, agreed, currency);
    if ("error" in plan) throw new FormError(plan.error);
    const m = (x: number) => formatMoney(x, currency);
    if (plan.totalMinor === plan.beforeMinor) return { ok: `It's already ${m(plan.totalMinor)} with VAT.` };
    if (!confirmed(form)) {
      return {
        confirm: {
          title: `Keep the price at ${m(plan.totalMinor)}, VAT included?`,
          items: [
            `The couple pay ${m(plan.totalMinor)} in all (was ${m(plan.beforeMinor)}).`,
            `The acts' fees stay at ${m(plan.actsMinor)}.`,
            `VAT ${m(plan.vatMinor)}, out of our share: we make ${m(plan.shareMinor)} (was ${m(plan.shareBeforeMinor)}).`,
          ],
          button: "Keep this price",
        },
      };
    }
    await prisma.$transaction(plan.gigs.map((g) => prisma.booking.update({ where: { id: g.id, agencyId: user.agencyId }, data: { feeMinor: g.feeMinor } })));
    await logActivity(user, "EVENT", e.id, "kept the agreed price, VAT included", `${m(plan.beforeMinor)} to ${m(plan.totalMinor)}`);
    revalidatePath(`/events/${e.id}`);
    for (const g of plan.gigs) revalidatePath(`/bookings/${g.id}`);
    return { ok: `Done: the couple pay ${m(plan.totalMinor)} in all, VAT included. We make ${m(plan.shareMinor)}.` };
  });
}
