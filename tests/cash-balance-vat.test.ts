import { describe, expect, it, vi } from "vitest";
import { formatMoney } from "@/lib/money";

vi.mock("server-only", () => ({}));

// A wedding paying its balance in cash: there's VAT in the balance only when staff set a smaller deposit than the
// business's share plus VAT, and the couple are told so. The musicians' fees never have VAT.
const m = (x: number) => formatMoney(x, "GBP");
// Tom's example: £1,600 price, acts £1,000, VAT on the £600 share only.
const gig = (depositMinor: number) => ({
  status: "CONFIRMED",
  currency: "GBP",
  payments: [],
  feeMinor: 160_000,
  dealType: "BUY_SELL",
  artistFeeMinor: 100_000,
  commissionPct: 0,
  bookingFeeMinor: 0,
  vatPct: 20,
  vatOnShare: true,
  depositMinor,
});

describe("VAT left in a cash balance", () => {
  it("is none with the usual deposit (the share plus VAT) or more, and the rest of the share's VAT with less", async () => {
    const { cashBalanceVat } = await import("@/lib/events");
    expect(cashBalanceVat([gig(72_000)])).toBe(0);
    expect(cashBalanceVat([gig(86_000)])).toBe(0);
    expect(cashBalanceVat([gig(6_000)])).toBe(11_000);
    expect(cashBalanceVat([{ ...gig(6_000), status: "CANCELLED" }])).toBe(0);
    expect(cashBalanceVat([{ ...gig(6_000), vatOnShare: false }])).toBe(0);
  });

  it("is worded for the couple", async () => {
    const { cashHow } = await import("@/lib/events");
    expect(cashHow("1 High St\nCardiff")).toBe("In cash, with no VAT, brought to 1 High St, Cardiff");
    expect(cashHow("1 High St", 11_000, m)).toBe(
      "In cash (it includes £110.00 VAT on the rest of our fee; none on your musicians' fees), brought to 1 High St",
    );
  });
});
