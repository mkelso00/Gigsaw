// "Keep the agreed price (VAT included)" on a wedding or event: the couple pay exactly the total they were promised,
// VAT included. Each act's fee stays as it is; each booking's price is set so its total with VAT comes to its part
// of the agreed total, so the VAT comes out of the business's share instead of being added on top. Nothing an act
// sees changes (their fee), and the VAT is still worked out the usual way (on the share for a cash balance, on the
// whole price otherwise). Pure, for the wedding page and its tests.

import { dealBreakdown, formatMoney, type DealInput } from "./money";
import { shareOut } from "./proposal-pay";

export type AgreedGig = DealInput & { id: string; status: string };

export type AgreedPlan = {
  /** Each booking's new price (feeMinor), and its total with VAT before and after. */
  gigs: { id: string; feeMinor: number; beforeMinor: number; afterMinor: number }[];
  beforeMinor: number;
  totalMinor: number;
  vatMinor: number;
  /** The business's share after VAT (the margin plus any booking fee). */
  shareMinor: number;
  shareBeforeMinor: number;
  actsMinor: number;
};

const totalAt = (g: AgreedGig, feeMinor: number) => dealBreakdown({ ...g, feeMinor }).totalDueMinor;

/** The price whose total with VAT is `target` (or as near as VAT rounding allows), never below the act's fee. */
function priceFor(g: AgreedGig, target: number): number {
  let lo = g.artistFeeMinor ?? 0;
  let hi = Math.max(lo, target);
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (totalAt(g, mid) < target) lo = mid + 1;
    else hi = mid;
  }
  // VAT rounding can step past the target by a penny: take whichever price lands nearer.
  return lo > (g.artistFeeMinor ?? 0) && target - totalAt(g, lo - 1) < totalAt(g, lo) - target ? lo - 1 : lo;
}

/** Why the agreed price can't be kept, or the new prices. */
export function planAgreedPrice(all: AgreedGig[], agreedMinor: number, currency = "GBP"): { error: string } | AgreedPlan {
  const gigs = all.filter((g) => g.status !== "CANCELLED");
  if (!gigs.length) return { error: "Add an act first" };
  if (!(agreedMinor > 0)) return { error: "Put in the total the couple agreed to pay" };
  // Only with each act's fee set: on commission the act's pay moves with the price, and it never should here.
  if (gigs.some((g) => g.dealType !== "BUY_SELL" || g.artistFeeMinor == null))
    return { error: "Each act needs a set fee (price and act's fee) first, so their pay stays the same." };
  const least = gigs.map((g) => totalAt(g, g.artistFeeMinor ?? 0));
  const leastMinor = least.reduce((t, x) => t + x, 0);
  if (agreedMinor < leastMinor) return { error: `That's less than the acts are paid: it needs to be at least ${formatMoney(leastMinor, currency)}.` };
  // The room above the acts' fees is shared out like the shares are now (or by the acts' fees, with no share yet).
  const before = gigs.map((g) => dealBreakdown(g));
  const shares = before.map((d) => Math.max(0, d.agencyMinor));
  const weights = shares.some((s) => s > 0) ? shares : gigs.map((g) => g.artistFeeMinor ?? 0);
  const extra = shareOut(agreedMinor - leastMinor, weights);
  const planned = gigs.map((g, i) => {
    const feeMinor = priceFor(g, least[i] + extra[i]);
    return { g, feeMinor, d: dealBreakdown({ ...g, feeMinor }) };
  });
  return {
    gigs: planned.map(({ g, feeMinor, d }, i) => ({ id: g.id, feeMinor, beforeMinor: before[i].totalDueMinor, afterMinor: d.totalDueMinor })),
    beforeMinor: before.reduce((t, d) => t + d.totalDueMinor, 0),
    totalMinor: planned.reduce((t, p) => t + p.d.totalDueMinor, 0),
    vatMinor: planned.reduce((t, p) => t + p.d.vatMinor, 0),
    shareMinor: planned.reduce((t, p) => t + p.d.agencyMinor, 0),
    shareBeforeMinor: before.reduce((t, d) => t + d.agencyMinor, 0),
    actsMinor: planned.reduce((t, p) => t + p.d.artistMinor, 0),
  };
}
