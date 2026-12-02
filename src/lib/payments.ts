// What's still to come in from the venue or client, and still to go out to the act, on a gig.
// A thin view of the ledger (src/domain/money/ledger.ts), kept for the callers that use these names.

import { gigBalance, type LedgerGig } from "@/domain/money/ledger";

export function outstanding(b: LedgerGig) {
  const g = gigBalance(b);
  return {
    /** Still owed by the venue or client, VAT and booking fee included. */
    toCollect: g.toCollectMinor,
    /** Still to pay the act. */
    toPay: g.toPayMinor,
    due: g.dueMinor,
    actPay: g.actPayMinor,
  };
}
