// How the couple pay for a wedding proposal. Everything is paid to the business, never to the band:
//
//   the deposit   the business's share (each line's price less the act's fee, plus any booking fee) plus VAT on
//                 it, unless staff set another amount (a smaller deposit, or 50%). It secures the date, and it's
//                 the same whichever way they pay the balance. The total and VAT don't change with it: a smaller
//                 one leaves the rest of the share and its VAT in the balance.
//   the balance   the acts' fees, either
//     CASH        in cash with no VAT, delivered to the business's address for cash payments (Settings), or
//     TRANSFER    by bank transfer (or card) with VAT on it, like everything else.
//
// The couple choose when they sign. CASH becomes the wedding's BALANCE_CASH pay plan (VAT on the business's share
// only, Booking.vatOnShare); TRANSFER is FULL (VAT on the whole sale, as every booking had before). Each booking's
// deposit is its line's share plus VAT, so the money here is exactly what dealBreakdown shows for the bookings once
// they're made: on the wedding page, the couple's page, the balance emails and the secure gate.
//
// The balance is the acts' fees by design (the business has accepted that for weddings): the couple only ever see it
// as "the balance", never as a fee. Pure, for the editor's live preview, the customer's page and acceptance.

import { balanceDueDate } from "./event-plan";
import { FormError } from "./forms";
import { dealBreakdown } from "./money";
import type { PayPlan } from "./pay-plan";
import { eventKindFor, lineDeal, lineFee, type ProposalLineMoney } from "./proposals";

export const BALANCE_OPTIONS = ["CASH", "TRANSFER"] as const;
export type BalanceOption = (typeof BALANCE_OPTIONS)[number];
export const isBalanceOption = (s: unknown): s is BalanceOption => s === "CASH" || s === "TRANSFER";

/** The wedding's pay plan (src/lib/pay-plan.ts) for each way to pay the balance. */
export const PLAN_FOR: Record<BalanceOption, PayPlan> = { CASH: "BALANCE_CASH", TRANSFER: "FULL" };

/**
 * The note under the ways to pay, when the business hasn't written its own (Settings, Contracts and invoices).
 * {business} is the business's name and {cashAddress} its address for cash payments.
 */
export const DEFAULT_PAY_NOTE =
  "The price shown is your deposit, including VAT. This secures your date. The remaining balance is the musicians' fee and has no VAT added. It's collected by {business} and passed directly to your musicians in full. It can be paid in cash and delivered to the following address: {cashAddress}. If you would like to transfer the remaining balance direct to {business} there will be an additional 20% added onto the remaining balance quoted in this proposal.";

/** The address for cash payments on one line, e.g. "63 Boverton Road, Llantwit Major, CF61 1YA". "" when there's none. */
export const cashAddressLine = (address: string | null | undefined) => (address ?? "").trim().replace(/\s*\n\s*/g, ", ");

/** The note with the business's name and cash address put in. */
export function payNoteText(note: string, o: { business: string; cashAddress: string }) {
  const address = cashAddressLine(o.cashAddress) || "the address we'll send you";
  return (note.trim() || DEFAULT_PAY_NOTE).replaceAll("{business}", o.business).replaceAll("{cashAddress}", address);
}

/** The box staff tick in the editor ("Offer: ..."), and its hint. */
export const BALANCE_OPTION_STAFF: Record<BalanceOption, { label: string; hint: string }> = {
  CASH: { label: "Cash balance (no VAT)", hint: "The acts' fees, paid to you in cash. No VAT on it." },
  TRANSFER: { label: "Bank transfer balance (+20% VAT)", hint: "The acts' fees plus VAT, paid to you by bank transfer or card." },
};

/** What the couple read on each, e.g. "Bank transfer balance, plus 20% VAT". */
export function balanceTitle(o: BalanceOption, vatPct: number | null, cashVatMinor = 0) {
  // A cash balance has no VAT on the musicians' fees; after a smaller deposit it carries the rest of the share's VAT.
  if (o === "CASH") return cashVatMinor > 0 ? "Pay the balance in cash" : "Pay the balance in cash, no VAT";
  return vatPct === 0 ? "Pay the balance by bank transfer" : `Pay the balance by bank transfer, plus ${vatPct ? `${vatPct}% ` : ""}VAT`;
}

/** The ways to pay the balance a new proposal offers: both for a wedding; anything else is paid as before. */
export function defaultPayOptions(eventType: string): BalanceOption[] {
  return eventKindFor(eventType) === "WEDDING" ? [...BALANCE_OPTIONS] : [];
}

/** The boxes ticked in the editor. A wedding needs at least one; anything else has none (paid as before). */
export function parsePayOptions(ticked: unknown[], eventType: string): BalanceOption[] {
  if (eventKindFor(eventType) !== "WEDDING") return [];
  const options = BALANCE_OPTIONS.filter((p) => ticked.includes(p));
  if (!options.length) throw new FormError("Tick at least one way the couple can pay the balance");
  return options;
}

type Offered = { eventType: string; payOptions: string[] };

/**
 * The ways to pay the balance the couple choose from. None for anything but a wedding, or for a proposal sent
 * before couples chose: those are paid as they always were (the proposal's own deposit, VAT on everything).
 */
export function payChoices(q: Offered): BalanceOption[] {
  if (eventKindFor(q.eventType) !== "WEDDING") return [];
  return BALANCE_OPTIONS.filter((p) => q.payOptions.includes(p));
}

/** The way to pay the couple chose (or the only one offered), or null when there's no choice (yet). */
export function chosenOption(q: Offered & { payPlan: string | null }): BalanceOption | null {
  const choices = payChoices(q);
  return choices.find((p) => p === q.payPlan) ?? (choices.length === 1 ? choices[0] : null);
}

/** What the couple picked on signing, checked against what's offered. Null when it isn't one of them. */
export function pickOption(q: Offered, asked: string | null | undefined): BalanceOption | null {
  const choices = payChoices(q);
  if (choices.length === 1) return choices[0];
  return choices.find((p) => p === asked) ?? null;
}

/**
 * depositMinor: on a wedding the couple choose on, 0 means the usual deposit (the share plus VAT); more than 0 is a
 * deposit staff set instead (a smaller one, or 50%). Anything else: the proposal's deposit, as before.
 */
export type PayQuote = Offered & { depositMinor: number; bookingFeeMinor: number; lines: ProposalLineMoney[] };

export type BalancePlan = {
  option: BalanceOption;
  /** The deposit, due now: the business's share plus VAT on it, or the amount staff set. The same for both options. */
  depositMinor: number;
  /** The VAT in the deposit. */
  depositVatMinor: number;
  /** The balance: the acts' fees, with VAT on them for a bank transfer. */
  balanceMinor: number;
  /** The VAT in the balance (none in cash). */
  balanceVatMinor: number;
  /** What the couple pay in all. */
  totalMinor: number;
  /** All the VAT. */
  vatMinor: number;
  /** The deposit each line's booking asks for, in line order. They add up to depositMinor. */
  lineDeposits: number[];
  /** The VAT rate, when every priced line has the same one (null when they differ). */
  vatPct: number | null;
  /** The deposit staff set, in place of the share plus VAT. */
  customDeposit: boolean;
};

/** Each line as the booking it becomes: VAT on the business's share only when the balance is paid in cash. */
export function lineDeals(lines: ProposalLineMoney[], bookingFeeMinor: number, option: BalanceOption | null) {
  return lines.map((l, i) => dealBreakdown({ ...lineDeal(l, lineFee(i, bookingFeeMinor)), vatOnShare: option === "CASH" }));
}

function vatRateOf(lines: ProposalLineMoney[]) {
  const rates = [...new Set(lines.filter((l) => l.saleMinor > 0).map((l) => l.vatPct))];
  return rates.length === 1 ? rates[0] : rates.length === 0 ? 0 : null;
}

/** Shares `amount` out across `weights` in proportion, in whole pence that add up to `amount`. */
export function shareOut(amount: number, weights: number[]): number[] {
  const sum = weights.reduce((t, w) => t + Math.max(0, w), 0);
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? amount : 0));
  const parts = weights.map((w) => Math.floor((amount * Math.max(0, w)) / sum));
  let left = amount - parts.reduce((t, x) => t + x, 0);
  for (let i = 0; left > 0; i = (i + 1) % parts.length) if (weights[i] > 0) (parts[i]++, left--);
  return parts;
}

/**
 * What paying the balance one way asks of the couple, deposit included. The total and the VAT never change with
 * the deposit: a deposit staff set smaller than the share plus VAT leaves the rest of the share, and its VAT, in the
 * balance (so a cash balance then has some VAT in it); a bigger one takes part of the acts' fees too.
 */
export function balancePlan(q: Pick<PayQuote, "bookingFeeMinor" | "lines"> & { depositMinor?: number }, option: BalanceOption): BalancePlan {
  const deals = lineDeals(q.lines, q.bookingFeeMinor, option);
  // The usual deposit is the share plus VAT on it whichever way the balance goes: worked out on the cash basis.
  const shares = lineDeals(q.lines, q.bookingFeeMinor, "CASH");
  const usual = shares.map((s, i) => Math.min(Math.max(0, s.agencyMinor + s.vatMinor), deals[i].totalDueMinor));
  const usualMinor = usual.reduce((t, x) => t + x, 0);
  const shareVatMinor = shares.reduce((t, s) => t + s.vatMinor, 0);
  const totalMinor = deals.reduce((t, d) => t + d.totalDueMinor, 0);
  const vatMinor = deals.reduce((t, d) => t + d.vatMinor, 0);
  const custom = (q.depositMinor ?? 0) > 0;
  const depositMinor = custom ? Math.min(q.depositMinor!, totalMinor) : usualMinor;
  // The VAT in the deposit: the share's VAT in proportion to how much of the share plus VAT it covers, then, past
  // that, the rest of the VAT in proportion to the rest of the total.
  let depositVatMinor = shareVatMinor;
  if (custom && depositMinor < usualMinor) depositVatMinor = Math.round((shareVatMinor * depositMinor) / usualMinor);
  else if (custom && depositMinor > usualMinor && totalMinor > usualMinor)
    depositVatMinor = Math.min(vatMinor, shareVatMinor + Math.round(((vatMinor - shareVatMinor) * (depositMinor - usualMinor)) / (totalMinor - usualMinor)));
  // Each line's booking carries its part of a set deposit: shared out like the usual deposits (or the totals).
  const lineDeposits = custom ? shareOut(depositMinor, usualMinor > 0 ? usual : deals.map((d) => d.totalDueMinor)) : usual;
  return {
    option,
    depositMinor,
    depositVatMinor,
    balanceMinor: Math.max(0, totalMinor - depositMinor),
    balanceVatMinor: Math.max(0, vatMinor - depositVatMinor),
    totalMinor,
    vatMinor,
    lineDeposits,
    vatPct: vatRateOf(q.lines),
    customDeposit: custom,
  };
}

/** Every way to pay the balance the proposal offers, with its money. Empty when the couple don't choose. */
export function balancePlans(q: PayQuote): BalancePlan[] {
  return payChoices(q).map((p) => balancePlan(q, p));
}

/** The deposit the couple are asked for: the share plus VAT (or the one staff set) on a wedding they choose on, else the proposal's own. */
export function proposalDeposit(q: PayQuote): number {
  const choices = payChoices(q);
  return choices.length ? balancePlan(q, choices[0]).depositMinor : q.depositMinor;
}

/**
 * A wedding proposal with a deposit isn't booked when it's accepted: the couple's terms say it's booked once
 * the deposit is in too. Until then its gigs are on Hold (src/lib/secure-event.ts). Other events, and a
 * wedding with no deposit, are booked as soon as they're accepted.
 */
export function holdsUntilDeposit(q: PayQuote) {
  return eventKindFor(q.eventType) === "WEDDING" && proposalDeposit(q) > 0;
}

/** When the balance is due: 3 months before the wedding (its first date). */
export const balanceDueFor = (lines: { date: string }[]) => {
  const first = lines
    .map((l) => l.date)
    .filter(Boolean)
    .sort()[0];
  return first ? balanceDueDate(first) : null;
};

/**
 * Why the ways to pay can't go to the couple yet, or null. The deposit is the business's share of each line and
 * the balance is the acts' fees, so every line needs its act's fee, and no more than its price.
 */
export function payProblem(q: PayQuote): string | null {
  if (!payChoices(q).length) return null;
  const n = (i: number) => (q.lines.length > 1 ? ` on line ${i + 1}` : "");
  for (const [i, l] of q.lines.entries()) {
    if (l.costMinor === null) return `Put in the act's fee${n(i)}. The deposit is your share of the price plus VAT, and the balance is the act's fee.`;
    if (l.costMinor > l.saleMinor) return `The act's fee${n(i)} is more than the price. Check them both.`;
  }
  return null;
}

/** What the couple tick to say how they'll pay, with what's due now and the balance. */
export function payPromise(p: BalancePlan, money: (x: number) => string) {
  const cash = p.balanceVatMinor > 0 ? `in cash, including VAT of ${money(p.balanceVatMinor)}` : "in cash, with no VAT";
  return `I'll pay the deposit of ${money(p.depositMinor)} now, and the balance of ${money(p.balanceMinor)} ${p.option === "CASH" ? cash : "by bank transfer"}`;
}

/**
 * The opening message at the top of every proposal, when the business hasn't written its own (Settings, Contracts
 * and invoices). {business} is the business's name and {occasion} "your wedding" or "your event".
 */
export const DEFAULT_PROPOSAL_WELCOME =
  "Thank you so much for thinking of {business} for {occasion}. We'd love to be part of it.\n\nWe've put everything together for you below: who'll be playing, when, and the price. Have a read through, and if you have any questions at all, just reply to our email or give us a call. When you're happy, sign at the bottom and we'll take it from there.";

/** The opening message with the business's name and the occasion put in. */
export function proposalWelcomeText(text: string, o: { business: string; eventType: string }) {
  const occasion =
    o.eventType === "WEDDING" ? "your wedding" : o.eventType === "CORPORATE" ? "your event" : o.eventType === "PRIVATE_PARTY" ? "your party" : "your event";
  return (text.trim() || DEFAULT_PROPOSAL_WELCOME).replaceAll("{business}", o.business).replaceAll("{occasion}", occasion);
}

// ---------------------------------------------------------------------------------------------------------
// Paying the business by bank transfer
// ---------------------------------------------------------------------------------------------------------

type BusinessBank = { bankAccountName?: string | null; bankSortCode?: string | null; bankAccountNumber?: string | null };

const sortCodeOf = (s: string) => {
  const d = s.replace(/\D/g, "");
  return d.length === 6 ? `${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4)}` : s.trim();
};

/** Whether the business has given its bank details (Settings, Contracts and invoices): name, sort code and account number. */
export function hasBankDetails(s: BusinessBank | null | undefined): boolean {
  return !!(s?.bankAccountName?.trim() && s.bankSortCode?.trim() && s.bankAccountNumber?.trim());
}

/**
 * What a customer quotes when they pay by transfer, so the payment can be matched: their surname and the date, e.g.
 * "Smith 14 Aug". At most 18 characters, as UK banking apps allow.
 */
export function payReference(customerName: string | null | undefined, dateKey: string | null | undefined): string {
  const surname =
    (customerName ?? "")
      .trim()
      .split(/\s+/)
      .filter((w) => !/^(&|and|\+)$/i.test(w))
      .pop() ?? "";
  const day =
    dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
      ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${dateKey}T12:00:00Z`))
      : "";
  return [surname.replace(/[^\p{L}\p{N}'-]/gu, ""), day].filter(Boolean).join(" ").slice(0, 18);
}

/** The business's bank details as lines for an email or page, with the reference to quote. Null until they're all given. */
export function bankTransferText(s: BusinessBank | null | undefined, reference?: string): string | null {
  if (!hasBankDetails(s)) return null;
  return [
    `Account name: ${s!.bankAccountName!.trim()}`,
    `Sort code: ${sortCodeOf(s!.bankSortCode!)}`,
    `Account number: ${s!.bankAccountNumber!.replace(/\s+/g, "")}`,
    ...(reference ? [`Reference: ${reference}`] : []),
  ].join("\n");
}
