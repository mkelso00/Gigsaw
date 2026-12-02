import { describe, expect, it } from "vitest";
import {
  invoiceChange,
  invoiceSnapshot,
  issueDecision,
  owedOnInvoice,
  paidTowards,
  paymentNoteFor,
  SPLIT_CHANGED,
  wantedInvoices,
  type InvoiceableBooking,
  type PayeeDetails,
} from "@/lib/act-invoice-rules";
import { gigSplit, ownShareMinor, parsePct, pctInput, pctLabel, readShares, shareAmounts, splitAmounts, SplitError } from "@/lib/pay-split";

// Splitting an act's pay between its people by percentage (src/lib/pay-split.ts), and what it does to the act's
// invoices (src/lib/act-invoice-rules.ts). The database side is in tests/pay-split-db.test.ts.

const names: Record<string, string> = { a: "Ann", b: "Ben", c: "Cat", d: "Dan", x: "Xena", y: "Yan", gone: "Old Gus" };
const nameOf = (id: string) => names[id] ?? id;
const band = ["a", "b", "c", "d"];
const quarters = band.map((personId) => ({ personId, bp: 2500 }));

describe("percentages", () => {
  it("reads whole numbers and up to two decimal places, as hundredths of a percent", () => {
    expect(parsePct("25")).toBe(2500);
    expect(parsePct("33.33")).toBe(3333);
    expect(parsePct("12.5%")).toBe(1250);
    expect(parsePct(" 100 ")).toBe(10000);
    expect(parsePct("0")).toBe(0);
    for (const bad of ["", "abc", "-5", "33.333", "101", "1e2", "25,5"]) expect(parsePct(bad)).toBeNull();
  });

  it("shows them without trailing zeros", () => {
    expect(pctLabel(2500)).toBe("25%");
    expect(pctLabel(3333)).toBe("33.33%");
    expect(pctLabel(1250)).toBe("12.5%");
    expect(pctInput(6005)).toBe("60.05");
  });

  it("checks a split adds up to exactly 100%, skipping blanks and zeros", () => {
    const v = (value: string, personId = "a") => ({ personId, name: nameOf(personId), value });
    expect(readShares([v("60", "a"), v("40", "b"), v("", "c"), v("0", "d")])).toEqual([
      { personId: "a", bp: 6000 },
      { personId: "b", bp: 4000 },
    ]);
    expect(readShares([v("33.33", "a"), v("33.33", "b"), v("33.34", "c")]).map((s) => s.bp)).toEqual([3333, 3333, 3334]);
    expect(() => readShares([v("60", "a"), v("30", "b")])).toThrow("The shares add up to 90%. They need to add up to 100%.");
    expect(() => readShares([v("33.333", "a")])).toThrow(SplitError);
    expect(() => readShares([v("", "a")])).toThrow("Give at least one person a share.");
  });
});

describe("the split for a gig", () => {
  const split = (over: Partial<Parameters<typeof gigSplit>[0]> = {}) =>
    gigSplit({ actShares: [], gigShares: [], actPeople: band, lineup: [], nameOf, ...over });

  it("is none when nothing's set: all to the act's payee, as before", () => {
    expect(split()).toEqual({ kind: "none" });
    // A line-up change alone changes nothing about who's paid.
    expect(
      split({
        lineup: [
          { personId: "a", change: "OUT" },
          { personId: "x", change: "IN" },
        ],
      }),
    ).toEqual({ kind: "none" });
  });

  it("is the act's split by default, and the gig's own instead when it has one", () => {
    expect(split({ actShares: quarters })).toEqual({ kind: "split", source: "act", shares: quarters.map((s) => ({ ...s, replaces: null })) });
    const gig = [
      { personId: "a", bp: 6000 },
      { personId: "b", bp: 4000 },
    ];
    expect(split({ actShares: quarters, gigShares: gig })).toEqual({ kind: "split", source: "gig", shares: gig.map((s) => ({ ...s, replaces: null })) });
  });

  it("gives a stand-in the share of the one member they replace, and the absent member nothing", () => {
    const s = split({
      actShares: quarters,
      lineup: [
        { personId: "b", change: "OUT" },
        { personId: "x", change: "IN" },
      ],
    });
    expect(s).toEqual({
      kind: "split",
      source: "act",
      shares: [
        { personId: "a", bp: 2500, replaces: null },
        { personId: "x", bp: 2500, replaces: "b" },
        { personId: "c", bp: 2500, replaces: null },
        { personId: "d", bp: 2500, replaces: null },
      ],
    });
  });

  it("does the same on a gig's own split, and leaves a stand-in it already names alone", () => {
    const gig = [
      { personId: "a", bp: 7000 },
      { personId: "b", bp: 3000 },
    ];
    const moved = split({
      gigShares: gig,
      lineup: [
        { personId: "b", change: "OUT" },
        { personId: "x", change: "IN" },
      ],
    });
    expect(moved).toMatchObject({ kind: "split", shares: [{ personId: "a" }, { personId: "x", bp: 3000, replaces: "b" }] });
    const named = split({
      gigShares: [
        { personId: "a", bp: 5000 },
        { personId: "x", bp: 5000 },
      ],
      lineup: [
        { personId: "b", change: "OUT" },
        { personId: "x", change: "IN" },
      ],
    });
    expect(named).toMatchObject({
      kind: "split",
      source: "gig",
      shares: [
        { personId: "a", replaces: null },
        { personId: "x", replaces: null },
      ],
    });
  });

  it("won't guess when who replaces whom isn't clear: the gig needs its own split", () => {
    const two = split({
      actShares: quarters,
      lineup: [
        { personId: "a", change: "OUT" },
        { personId: "b", change: "OUT" },
        { personId: "x", change: "IN" },
        { personId: "y", change: "IN" },
      ],
    });
    expect(two).toEqual({
      kind: "problem",
      source: "act",
      reason: "Ann and Ben are off and Xena and Yan are standing in, so it isn't clear whose share goes to whom. Set the pay split for this gig.",
    });
    expect(split({ actShares: quarters, lineup: [{ personId: "a", change: "OUT" }] })).toMatchObject({
      kind: "problem",
      reason: "Ann is off this gig but has a share of the pay. Set the pay split for this gig.",
    });
    expect(split({ actShares: quarters, lineup: [{ personId: "x", change: "IN" }] })).toMatchObject({
      kind: "problem",
      reason: "Xena is standing in but has no share of the pay. Set the pay split for this gig.",
    });
  });

  it("flags a share for someone who's left the act, or isn't playing a gig it's set for", () => {
    const left = split({
      actShares: [
        { personId: "gone", bp: 5000 },
        { personId: "a", bp: 5000 },
      ],
    });
    expect(left).toMatchObject({ kind: "problem", reason: "Old Gus has a share of the act's pay but isn't in the act any more. Change the act's pay split." });
    expect(split({ gigShares: [{ personId: "y", bp: 10000 }] })).toMatchObject({
      kind: "problem",
      source: "gig",
      reason: expect.stringContaining("Yan has a share"),
    });
  });
});

describe("amounts", () => {
  it("add up to the fee exactly, the odd pennies to the largest share", () => {
    const thirds = splitAmounts(10_000, [
      { personId: "a", bp: 3333 },
      { personId: "b", bp: 3333 },
      { personId: "c", bp: 3334 },
    ]);
    expect(thirds.map((s) => s.minor)).toEqual([3333, 3333, 3334]);
    const q = splitAmounts(100_003, quarters);
    expect(q.map((s) => s.minor)).toEqual([25_003, 25_000, 25_000, 25_000]);
    expect(q.reduce((t, s) => t + s.minor, 0)).toBe(100_003);
    const uneven = splitAmounts(33_333, [
      { personId: "a", bp: 6000 },
      { personId: "b", bp: 4000 },
    ]);
    expect(uneven.map((s) => s.minor)).toEqual([20_000, 13_333]);
  });

  it("always give the odd pennies to the same person, whatever order the shares come in", () => {
    const one = shareAmounts(100_003, quarters);
    const other = shareAmounts(100_003, [...quarters].reverse());
    expect(new Map(one.map((s) => [s.personId, s.minor]))).toEqual(new Map(other.map((s) => [s.personId, s.minor])));
    for (const total of [1, 7, 99_999, 123_457]) expect(shareAmounts(total, quarters).reduce((t, s) => t + s.minor, 0)).toBe(total);
  });
});

describe("what a person sees", () => {
  const gig = (over: Record<string, unknown> = {}) => ({
    payShares: [],
    lineup: [],
    artist: { payShares: quarters, members: band.map((id) => ({ person: { id } })), partActs: [] },
    ...over,
  });

  it("is only their own share, a stand-in's included, and nothing for an absent member", () => {
    expect(ownShareMinor(gig(), 40_000, "a")).toBe(10_000);
    const dep = gig({
      lineup: [
        { personId: "b", change: "OUT" },
        { personId: "x", change: "IN" },
      ],
    });
    expect(ownShareMinor(dep, 40_000, "x")).toBe(10_000);
    expect(ownShareMinor(dep, 40_000, "b")).toBe(0);
    // Not worked out yet: nothing rather than the act's fee.
    expect(ownShareMinor(gig({ lineup: [{ personId: "x", change: "IN" }] }), 40_000, "a")).toBe(0);
  });

  it("is null when the pay isn't split, or for an act's own login, so the act's fee shows as before", () => {
    expect(ownShareMinor(gig({ artist: { payShares: [], members: [], partActs: [] } }), 40_000, "a")).toBeNull();
    expect(ownShareMinor(gig(), 40_000, null)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------
// Invoices for a split pay
// ---------------------------------------------------------------------------------------------------------

const now = new Date("2026-12-12T23:00:00Z");
const HOUR = 3_600_000;
const person = (personId: string, over: Partial<PayeeDetails> = {}): PayeeDetails => ({
  personId,
  name: nameOf(personId),
  address: "1 High Street",
  vatRegistered: false,
  vatNumber: "",
  bankAccountName: nameOf(personId),
  bankSortCode: "12-34-56",
  bankAccountNumber: "12345678",
  detailsCompletedAt: new Date("2026-11-01T10:00:00Z"),
  ...over,
});
const shares = (fee: number, ids = band, over: Record<string, Partial<PayeeDetails>> = {}) =>
  splitAmounts(
    fee,
    ids.map((personId) => ({ personId, bp: 10_000 / ids.length })),
  ).map((s) => ({ personId: s.personId, bp: s.bp, netMinor: s.minor, payee: person(s.personId, over[s.personId]) }));
const gig = (over: Partial<InvoiceableBooking> = {}): InvoiceableBooking => ({
  dealType: "BUY_SELL",
  feeMinor: 90_000,
  artistFeeMinor: 40_000,
  commissionPct: 15,
  vatPct: 20,
  bookingFeeMinor: 0,
  status: "CONFIRMED",
  demo: false,
  artistId: "act1",
  setStart: new Date(now.getTime() - 4 * HOUR),
  setEnd: new Date(now.getTime() - 2 * HOUR),
  checkIns: [],
  payments: [],
  artist: { name: "The Slapbacks" },
  payee: person("a"),
  split: { kind: "split", shares: shares(40_000) },
  ...over,
});

const inGbp = (over: Partial<InvoiceableBooking> = {}) => ({ ...gig(over), currency: "GBP" });

describe("invoices for a split pay", () => {
  it("are one per share, each to that person for their share", () => {
    const d = issueDecision(gig(), now);
    expect(d).toMatchObject({ issue: true, netMinor: 40_000 });
    if (!d.issue) throw new Error("expected an invoice");
    expect(wantedInvoices("bk1", d, person("a"))).toEqual(band.map((id) => ({ key: `bk1:${id}`, payee: person(id), netMinor: 10_000, shareBp: 2500 })));
    // Not split: the one for the payee, keyed by the booking alone, as every invoice before.
    const one = issueDecision(gig({ split: { kind: "none" } }), now);
    if (!one.issue) throw new Error("expected an invoice");
    expect(wantedInvoices("bk1", one, person("a"))).toEqual([{ key: "bk1", payee: person("a"), netMinor: 40_000, shareBp: null }]);
  });

  it("wait for everyone with a share to finish their details, and for a split that can't be worked out", () => {
    expect(issueDecision(gig({ split: { kind: "split", shares: shares(40_000, band, { c: { detailsCompletedAt: null } }) } }), now)).toEqual({
      issue: false,
      reason: "Waiting for details from Cat",
      waiting: true,
    });
    expect(issueDecision(gig({ split: { kind: "problem", reason: "Set the pay split for this gig." } }), now)).toEqual({
      issue: false,
      reason: "Set the pay split for this gig.",
      waiting: true,
    });
    // No lead chosen doesn't matter when it's split.
    expect(issueDecision(gig({ payee: null }), now).issue).toBe(true);
  });

  it("are replaced when the split, a share's amount or that person's details change, and not for anyone else's", () => {
    const live = (id: string, over: Partial<PayeeDetails> = {}) => ({
      ...invoiceSnapshot("The Slapbacks", person(id, over)),
      artistId: "act1",
      currency: "GBP",
      netMinor: 10_000,
      vatMinor: 0,
      shareBp: 2500,
    });
    expect(invoiceChange(live("a"), inGbp())).toBeNull();
    expect(invoiceChange(live("a"), inGbp({ split: { kind: "split", shares: shares(40_000, ["a", "b"]) } }))).toEqual({ keep: true, reason: SPLIT_CHANGED });
    expect(invoiceChange(live("d"), inGbp({ split: { kind: "split", shares: shares(40_000, ["a", "b", "c"]) } }))?.reason).toBe(SPLIT_CHANGED);
    expect(invoiceChange(live("a"), inGbp({ artistFeeMinor: 44_000, split: { kind: "split", shares: shares(44_000) } }))?.reason).toBe("The fee changed");
    expect(invoiceChange(live("a", { bankAccountNumber: "999" }), inGbp())?.reason).toBe("The payee's bank details changed");
    // A whole-fee invoice once the pay is split, and a share's once it isn't.
    expect(invoiceChange({ ...live("a"), netMinor: 40_000, shareBp: null }, inGbp())?.reason).toBe(SPLIT_CHANGED);
    expect(invoiceChange(live("a"), inGbp({ split: { kind: "none" } }))?.reason).toBe(SPLIT_CHANGED);
    // Held while it can't be worked out, or while someone with a share is changing their details.
    expect(invoiceChange(live("a"), inGbp({ split: { kind: "problem", reason: "x" } }))).toBeNull();
    expect(invoiceChange(live("a"), inGbp({ split: { kind: "split", shares: shares(40_000, band, { b: { detailsCompletedAt: null } }) } }))).toBeNull();
  });
});

describe("what's paid towards each share's invoice", () => {
  const inv = (n: number, total = 10_000) => ({ id: `i${n}`, number: `SB-000${n}`, seq: n, totalMinor: total, status: "ISSUED" });
  const live = [inv(1), inv(2), inv(3), inv(4)];

  it("counts a payment made for one invoice towards that one only", () => {
    const pays = [{ direction: "OUT", amountMinor: 10_000, note: paymentNoteFor("SB-0003") }];
    expect(paidTowards(live, pays)).toEqual(
      new Map([
        ["i1", 0],
        ["i2", 0],
        ["i3", 10_000],
        ["i4", 0],
      ]),
    );
    expect(owedOnInvoice(live[2], pays, live)).toBe(0);
    expect(owedOnInvoice(live[0], pays, live)).toBe(10_000);
  });

  it("puts any other payment out towards them in turn, and with one invoice counts everything, as before", () => {
    const pays = [
      { direction: "OUT", amountMinor: 15_000, note: "Marked paid from Payments" },
      { direction: "IN", amountMinor: 90_000 },
    ];
    expect([...paidTowards(live, pays).values()]).toEqual([10_000, 5_000, 0, 0]);
    expect(owedOnInvoice(live[1], pays, live)).toBe(5_000);
    expect(owedOnInvoice(inv(1, 40_000), pays)).toBe(25_000);
    expect(owedOnInvoice(inv(1, 40_000), pays, [inv(1, 40_000)])).toBe(25_000);
  });
});
