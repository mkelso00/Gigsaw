import { describe, expect, it } from "vitest";
import { addUp, allocate, gigBalance, paymentTotals, type LedgerGig } from "@/domain/money/ledger";
import { eventTotals } from "@/lib/events";
import { gigOwed } from "@/lib/pay-links";
import { outstanding } from "@/lib/payments";

// What's owed, worked out once (src/domain/money/ledger.ts), and the older names that now ask it.

const gig = (o: Partial<LedgerGig> & { id?: string } = {}): LedgerGig & { id: string } => ({
  id: "a",
  // £500 sale, £400 to the act, £50 booking fee, 20% VAT: the client pays £660 in all.
  dealType: "BUY_SELL",
  feeMinor: 50000,
  artistFeeMinor: 40000,
  commissionPct: 15,
  vatPct: 20,
  bookingFeeMinor: 5000,
  depositMinor: 10000,
  payments: [],
  ...o,
});
const IN = (amountMinor: number, kind = "BALANCE") => ({ direction: "IN", kind, amountMinor });
const OUT = (amountMinor: number, kind = "SETTLEMENT") => ({ direction: "OUT", kind, amountMinor });

describe("one gig", () => {
  it("is owed in full both ways before anything is paid", () => {
    expect(gigBalance(gig())).toMatchObject({
      dueMinor: 66000,
      toCollectMinor: 66000,
      actPayMinor: 40000,
      toPayMinor: 40000,
      depositLeftMinor: 10000,
    });
  });

  it("takes payments off each side, never going below zero", () => {
    const b = gigBalance(gig({ payments: [IN(4000, "DEPOSIT"), IN(2000), OUT(45000)] }));
    expect(b).toMatchObject({ receivedMinor: 6000, toCollectMinor: 60000, depositReceivedMinor: 4000, depositLeftMinor: 6000, paidOutMinor: 45000, toPayMinor: 0 });
  });

  it("never asks for more deposit than is still owed in all", () => {
    expect(gigBalance(gig({ payments: [IN(60000)] })).depositLeftMinor).toBe(6000);
    expect(gigBalance(gig({ depositMinor: 0 })).depositLeftMinor).toBe(0);
  });

  it("counts every payment out as paid to the act", () => {
    expect(paymentTotals([OUT(100, "EXPENSE"), OUT(200)])).toEqual({ receivedMinor: 0, paidOutMinor: 300, depositReceivedMinor: 0 });
  });
});

describe("several gigs", () => {
  const overpaid = gig({ id: "a", payments: [IN(70000)] }); // £40 over
  const unpaid = gig({ id: "b" });

  it("adds up what's owed gig by gig, so an overpayment doesn't hide what another gig owes", () => {
    const t = addUp([overpaid, unpaid]);
    expect(t).toMatchObject({ gigs: 2, dueMinor: 132000, receivedMinor: 70000, toCollectMinor: 66000 });
  });

  it("and in all, for one bill to one payer, where it does count against the rest", () => {
    expect(addUp([overpaid, unpaid]).netToCollectMinor).toBe(62000);
  });

  it("gives a wedding's totals the one payer's way, leaving cancelled gigs out", () => {
    const e = eventTotals([
      { ...overpaid, status: "CONFIRMED", currency: "GBP" },
      { ...unpaid, status: "CONFIRMED", currency: "GBP" },
      { ...unpaid, id: "c", status: "CANCELLED", currency: "GBP" },
    ]);
    expect(e).toMatchObject({ acts: 2, total: 132000, received: 70000, outstanding: 62000, sale: 100000, fees: 10000, vat: 22000, cost: 80000, margin: 30000 });
  });
});

describe("the older names agree with the ledger", () => {
  it("outstanding (Payments page, mark paid) and gigOwed (pay links) are the ledger's numbers", () => {
    const g = gig({ payments: [IN(4000, "DEPOSIT"), OUT(10000)] });
    const b = gigBalance(g);
    expect(outstanding(g)).toEqual({ toCollect: b.toCollectMinor, toPay: b.toPayMinor, due: b.dueMinor, actPay: b.actPayMinor });
    expect(gigOwed({ ...g, id: "a", depositMinor: 10000 })).toEqual({ total: b.toCollectMinor, deposit: b.depositLeftMinor });
  });
});

describe("sharing money received across gigs", () => {
  it("fills unpaid deposits first, soonest gig first, then the rest", () => {
    const parts = allocate("BALANCE", 30000, [gig({ id: "a" }), gig({ id: "b" })]);
    expect(parts).toEqual([
      { bookingId: "a", kind: "DEPOSIT", amountMinor: 10000 },
      { bookingId: "b", kind: "DEPOSIT", amountMinor: 10000 },
      { bookingId: "a", kind: "BALANCE", amountMinor: 10000 },
    ]);
  });

  it("puts anything over what's owed on the last gig", () => {
    const parts = allocate("BALANCE", 140000, [gig({ id: "a" }), gig({ id: "b" })]);
    expect(parts.reduce((t, p) => t + p.amountMinor, 0)).toBe(140000);
    expect(parts.filter((p) => p.bookingId === "b").reduce((t, p) => t + p.amountMinor, 0)).toBe(74000);
  });

  it("shares nothing when there's nothing to share or nowhere to put it", () => {
    expect(allocate("BALANCE", 0, [gig()])).toEqual([]);
    expect(allocate("BALANCE", 100, [])).toEqual([]);
  });
});
