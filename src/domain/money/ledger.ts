// What's owed on a gig, worked out in one place. Every page, report, export, invoice, pay link and
// "mark paid" asks here, so they can't disagree. Pure (no database): tested in tests/ledger.test.ts.
//
// A gig's money has two sides:
//   in:  what the venue or client pays (performance fee, booking fee and VAT) against payments IN
//   out: what the act is owed against payments OUT
// The deal maths (commission, sale and cost, VAT) is dealBreakdown in src/lib/money.ts; this file adds
// the payments to it. Which gigs a page includes (cancelled, archived, future) is still each page's choice.

import { dealBreakdown, type DealBreakdown, type DealInput } from "@/lib/money";

export type LedgerPayment = { direction: string; kind: string; amountMinor: number };

/** A gig as the ledger sees it: its deal, its deposit (if any) and its payments. */
export type LedgerGig = DealInput & { depositMinor?: number; payments: LedgerPayment[] };

/** Money in and out across some payments. Every payment out counts as paid to the act. */
export function paymentTotals(payments: LedgerPayment[]) {
  let receivedMinor = 0;
  let paidOutMinor = 0;
  let depositReceivedMinor = 0;
  for (const p of payments) {
    if (p.direction === "IN") {
      receivedMinor += p.amountMinor;
      if (p.kind === "DEPOSIT") depositReceivedMinor += p.amountMinor;
    } else {
      paidOutMinor += p.amountMinor;
    }
  }
  return { receivedMinor, paidOutMinor, depositReceivedMinor };
}

export type GigBalance = {
  deal: DealBreakdown;
  /** What the venue or client pays in all: performance fee, booking fee and VAT. */
  dueMinor: number;
  receivedMinor: number;
  /** Still owed by the venue or client (never below zero). */
  toCollectMinor: number;
  /** What the act is owed in all. */
  actPayMinor: number;
  paidOutMinor: number;
  /** Still to pay the act (never below zero). */
  toPayMinor: number;
  depositMinor: number;
  depositReceivedMinor: number;
  /** What's left of the deposit, never more than is still owed in all. */
  depositLeftMinor: number;
};

/** Everything owed on one gig, both ways. */
export function gigBalance(g: LedgerGig): GigBalance {
  const deal = dealBreakdown(g);
  const t = paymentTotals(g.payments);
  const toCollectMinor = Math.max(0, deal.totalDueMinor - t.receivedMinor);
  const depositMinor = Math.max(0, g.depositMinor ?? 0);
  return {
    deal,
    dueMinor: deal.totalDueMinor,
    receivedMinor: t.receivedMinor,
    toCollectMinor,
    actPayMinor: deal.artistMinor,
    paidOutMinor: t.paidOutMinor,
    toPayMinor: Math.max(0, deal.artistMinor - t.paidOutMinor),
    depositMinor,
    depositReceivedMinor: t.depositReceivedMinor,
    depositLeftMinor: Math.min(toCollectMinor, Math.max(0, depositMinor - t.depositReceivedMinor)),
  };
}

/**
 * Several gigs added up, e.g. a wedding's acts or a report row. The caller picks the gigs (and makes
 * sure they're in one currency: amounts in different currencies are never added together).
 *
 * What's still owed comes two ways, for two questions:
 *   toCollectMinor / toPayMinor: gig by gig, so money paid over on one gig doesn't hide what's owed on
 *     another (the Payments page and reports, where each gig is chased on its own).
 *   netToCollectMinor / netToPayMinor: the whole lot at once, so one payer's overpayment on one gig counts
 *     against the rest (a wedding's balance, a venue statement: one bill to one payer).
 */
export function addUp(gigs: LedgerGig[]) {
  const t = {
    gigs: 0,
    /** Performance fees (the sale), before VAT. */
    saleMinor: 0,
    bookingFeeMinor: 0,
    vatMinor: 0,
    dueMinor: 0,
    /** What the acts are owed. */
    costMinor: 0,
    /** What the business keeps, booking fees included. */
    agencyMinor: 0,
    receivedMinor: 0,
    depositReceivedMinor: 0,
    depositMinor: 0,
    toCollectMinor: 0,
    paidOutMinor: 0,
    toPayMinor: 0,
  };
  for (const g of gigs) {
    const b = gigBalance(g);
    t.gigs++;
    t.saleMinor += b.deal.grossMinor;
    t.bookingFeeMinor += b.deal.bookingFeeMinor;
    t.vatMinor += b.deal.vatMinor;
    t.dueMinor += b.dueMinor;
    t.costMinor += b.actPayMinor;
    t.agencyMinor += b.deal.agencyMinor;
    t.receivedMinor += b.receivedMinor;
    t.depositReceivedMinor += b.depositReceivedMinor;
    t.depositMinor += b.depositMinor;
    t.toCollectMinor += b.toCollectMinor;
    t.paidOutMinor += b.paidOutMinor;
    t.toPayMinor += b.toPayMinor;
  }
  return {
    ...t,
    netToCollectMinor: Math.max(0, t.dueMinor - t.receivedMinor),
    netToPayMinor: Math.max(0, t.costMinor - t.paidOutMinor),
  };
}

export type InKind = "DEPOSIT" | "BALANCE";
export type PaymentPart = { bookingId: string; kind: InKind; amountMinor: number };

/**
 * Share money received across the gigs it's for, soonest first (pass them in date order): a card
 * payment from a pay link, or a payment recorded by hand for a wedding or event. Unpaid deposits are
 * filled first and logged as deposits, so a balance paid in one go still marks the deposit as paid.
 * Anything over what's owed (e.g. the fee went down after the client paid) goes on the last gig.
 */
export function allocate(kind: InKind, amountMinor: number, gigs: (LedgerGig & { id: string })[]): PaymentPart[] {
  if (amountMinor <= 0 || !gigs.length) return [];
  const owed = gigs.map((g) => {
    const b = gigBalance(g);
    return { total: b.toCollectMinor, deposit: b.depositLeftMinor };
  });
  const parts = new Map<string, PaymentPart>();
  const add = (bookingId: string, k: InKind, amount: number) => {
    if (amount <= 0) return;
    const key = `${bookingId}|${k}`;
    const p = parts.get(key);
    if (p) p.amountMinor += amount;
    else parts.set(key, { bookingId, kind: k, amountMinor: amount });
  };
  let left = amountMinor;
  // Deposits first.
  gigs.forEach((g, i) => {
    const part = Math.min(left, owed[i].deposit);
    add(g.id, "DEPOSIT", part);
    owed[i].total -= part;
    left -= part;
  });
  // Then the rest of what's owed.
  gigs.forEach((g, i) => {
    const part = Math.min(left, owed[i].total);
    add(g.id, kind, part);
    left -= part;
  });
  add(gigs[gigs.length - 1].id, kind, left);
  return [...parts.values()];
}
