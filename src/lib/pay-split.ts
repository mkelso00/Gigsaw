// Splitting an act's pay between its people by percentage, kept pure (no database) so it's unit tested in
// tests/pay-split.test.ts. The database side is in ./payee-server.ts (splitFor) and ./act-invoices.ts.
//
// By default an act's pay goes to one person, its payee (src/lib/payee.ts): the band's lead, the only person in a solo
// act, or the act itself. Staff can instead split it by percentage on the act's page (ActPayShare: The Slapbacks 25%
// each, a duo 60/40), and change it for one gig on the booking (BookingPayShare). Shares are kept in hundredths of a
// percent (2500 is 25%), so 33.33% is exact; they're more than 0 and add up to exactly 100%.
//
// The split for a gig is the gig's own if it has one, else the act's, else none (all to the payee, as before). Then the
// line-up (src/lib/lineup.ts) is applied: a stand-in gets the share of the member they replace. With one member off and
// one standing in that's clear. Anything else (two off and two in, someone off with nobody in, someone in with nobody
// off) can't be guessed: the gig needs its own split, and no invoice is made until it has one.
//
// Amounts: each share is the act's fee times the percentage, rounded down to the penny, and the pennies left over go to
// the largest share (on a tie, the first by the person's id: shareAmounts), so the shares always add up to the fee exactly.
//
// Each share is paid on its own: one self-billing invoice per person, made out to them with their own details.

/** 100% in hundredths of a percent. */
export const FULL_BP = 10_000;

export type ShareRow = { personId: string; bp: number };

/** "25", "33.33", "12.5%" as hundredths of a percent, or null when it isn't a percentage with up to 2 decimal places. */
export function parsePct(input: string): number | null {
  const s = input.trim().replace(/%$/, "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const bp = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return bp >= 0 && bp <= FULL_BP ? bp : null;
}

/** 2500 as "25%", 3333 as "33.33%", 1250 as "12.5%". */
export function pctLabel(bp: number) {
  return `${pctInput(bp)}%`;
}

/** 2500 as "25", 3333 as "33.33", for a form field. */
export function pctInput(bp: number) {
  const whole = Math.floor(bp / 100);
  const frac = bp % 100;
  if (!frac) return String(whole);
  return `${whole}.${String(frac).padStart(2, "0").replace(/0$/, "")}`;
}

/**
 * The shares typed into a split form, each person's percentage under `pct_<personId>` (blank or 0 for no share), checked:
 * each a percentage with up to 2 decimal places, adding up to 100%. Throws a message to show.
 */
export function readShares(values: { personId: string; name: string; value: string }[]): ShareRow[] {
  const rows: ShareRow[] = [];
  for (const v of values) {
    if (!v.value.trim()) continue;
    const bp = parsePct(v.value);
    if (bp === null) throw new SplitError(`${v.name}'s share isn't a percentage. Use a number like 25 or 33.33.`);
    if (bp > 0) rows.push({ personId: v.personId, bp });
  }
  if (!rows.length) throw new SplitError("Give at least one person a share.");
  const total = rows.reduce((t, r) => t + r.bp, 0);
  if (total !== FULL_BP) throw new SplitError(`The shares add up to ${pctLabel(total)}. They need to add up to 100%.`);
  return rows;
}

/** A split that can't be saved, with why. */
export class SplitError extends Error {}

export type LineupChange = { personId: string; change: string };

export type SplitShare = {
  personId: string;
  bp: number;
  /** The member whose share a stand-in has, when they're standing in for them. */
  replaces: string | null;
};

export type GigSplit =
  /** No split: all of it to the act's payee, as before. */
  | { kind: "none" }
  | { kind: "split"; source: "gig" | "act"; shares: SplitShare[] }
  /** The split can't be worked out for this gig's line-up: it needs its own. */
  | { kind: "problem"; source: "gig" | "act"; reason: string };

const names = (ids: string[], nameOf: (id: string) => string) => {
  const n = ids.map(nameOf);
  return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
};

/** What to do about a split that can't be worked out. */
export const SET_GIG_SPLIT = "Set the pay split for this gig.";

/**
 * The split for one gig: the gig's own, else the act's, else none; with the line-up applied (see the top of this file).
 * `actPeople` are the act's people (its members and those of acts it's built from), `nameOf` names anyone for messages.
 */
export function gigSplit(input: {
  actShares: ShareRow[];
  gigShares: ShareRow[];
  actPeople: string[];
  lineup: LineupChange[];
  nameOf: (personId: string) => string;
}): GigSplit {
  const source = input.gigShares.length ? "gig" : input.actShares.length ? "act" : null;
  if (!source) return { kind: "none" };
  const base = (source === "gig" ? input.gigShares : input.actShares).filter((s) => s.bp > 0);
  const nameOf = input.nameOf;
  const total = base.reduce((t, s) => t + s.bp, 0);
  if (total !== FULL_BP) return { kind: "problem", source, reason: `The pay split adds up to ${pctLabel(total)}, not 100%. Change it.` };
  const out = new Set(input.lineup.filter((l) => l.change === "OUT").map((l) => l.personId));
  const ins = input.lineup.filter((l) => l.change === "IN").map((l) => l.personId);
  const inSet = new Set(ins);
  const people = new Set(input.actPeople);
  const has = new Set(base.map((s) => s.personId));

  // Shares for people who aren't in the act (and aren't standing in on this gig).
  const gone = base.filter((s) => !people.has(s.personId) && !inSet.has(s.personId)).map((s) => s.personId);
  if (gone.length) {
    const who = names(gone, nameOf);
    return source === "gig"
      ? {
          kind: "problem",
          source,
          reason: `${who} ${gone.length === 1 ? "has" : "have"} a share of the pay but ${gone.length === 1 ? "isn't" : "aren't"} playing. ${SET_GIG_SPLIT}`,
        }
      : {
          kind: "problem",
          source,
          reason: `${who} ${gone.length === 1 ? "has" : "have"} a share of the act's pay but ${gone.length === 1 ? "isn't" : "aren't"} in the act any more. Change the act's pay split.`,
        };
  }
  const offWithShare = base.filter((s) => out.has(s.personId)).map((s) => s.personId);
  const inWithout = ins.filter((id) => !has.has(id));
  if (!offWithShare.length && !inWithout.length) return { kind: "split", source, shares: base.map((s) => ({ ...s, replaces: null })) };
  if (offWithShare.length === 1 && inWithout.length === 1) {
    const [off] = offWithShare;
    const [dep] = inWithout;
    return { kind: "split", source, shares: base.map((s) => (s.personId === off ? { personId: dep, bp: s.bp, replaces: off } : { ...s, replaces: null })) };
  }
  const off = names(offWithShare, nameOf);
  const dep = names(inWithout, nameOf);
  const reason = !inWithout.length
    ? `${off} ${offWithShare.length === 1 ? "is" : "are"} off this gig but ${offWithShare.length === 1 ? "has" : "have"} a share of the pay. ${SET_GIG_SPLIT}`
    : !offWithShare.length
      ? `${dep} ${inWithout.length === 1 ? "is" : "are"} standing in but ${inWithout.length === 1 ? "has" : "have"} no share of the pay. ${SET_GIG_SPLIT}`
      : `${off} ${offWithShare.length === 1 ? "is" : "are"} off and ${dep} ${inWithout.length === 1 ? "is" : "are"} standing in, so it isn't clear whose share goes to whom. ${SET_GIG_SPLIT}`;
  return { kind: "problem", source, reason };
}

/**
 * The fee split into shares in minor units, adding up to the fee exactly: each rounded down, and the pennies left over
 * to the largest share (the first of those in the order given on a tie). Shares keep the order given.
 */
export function splitAmounts<T extends { bp: number }>(totalMinor: number, shares: T[]): (T & { minor: number })[] {
  const out = shares.map((s) => ({ ...s, minor: Math.floor((totalMinor * s.bp) / FULL_BP) }));
  const left = totalMinor - out.reduce((t, s) => t + s.minor, 0);
  if (left && out.length) {
    let big = 0;
    for (let i = 1; i < out.length; i++) if (out[i].bp > out[big].bp) big = i;
    out[big].minor += left;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// What a person sees of it: only their own share
// ---------------------------------------------------------------------------------------------------------

/** What a gig needs loaded (a Prisma select) to work out someone's share: the act's people and split, the gig's split and line-up. */
export const SHARE_SELECT = {
  payShares: { select: { personId: true, bp: true } },
  lineup: { select: { personId: true, change: true } },
  artist: {
    select: {
      payShares: { select: { personId: true, bp: true } },
      members: { select: { person: { select: { id: true } } } },
      partActs: { select: { child: { select: { members: { select: { person: { select: { id: true } } } } } } } },
    },
  },
} as const;

export type ShareGig = {
  payShares?: ShareRow[];
  lineup?: { personId: string; change: string }[];
  artist: {
    payShares?: ShareRow[];
    members: { person: { id: string } }[];
    partActs?: { child: { members: { person: { id: string } }[] } }[];
  } | null;
};

/**
 * A split's shares in minor units, the same way wherever it's worked out (the invoices, and what each person sees), so
 * the odd pennies always go to the same person: splitAmounts over the shares in person id order.
 */
export function shareAmounts<T extends { personId: string; bp: number }>(totalMinor: number, shares: T[]): (T & { minor: number })[] {
  return splitAmounts(
    totalMinor,
    [...shares].sort((a, b) => (a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0)),
  );
}

/**
 * One person's own pay on a gig whose act's pay is split: their share's amount, or 0 when they have none or the split
 * can't be worked out for the line-up yet (they never see the act's whole fee instead). Null when the pay isn't split,
 * or for an act's own login (no person), so the caller shows what it always has.
 */
export function ownShareMinor(gig: ShareGig, totalMinor: number, personId: string | null): number | null {
  if (!gig.artist || !personId) return null;
  const actPeople = [...gig.artist.members, ...(gig.artist.partActs ?? []).flatMap((p) => p.child.members)].map((m) => m.person.id);
  const split = gigSplit({ actShares: gig.artist.payShares ?? [], gigShares: gig.payShares ?? [], actPeople, lineup: gig.lineup ?? [], nameOf: () => "" });
  if (split.kind === "none") return null;
  if (split.kind === "problem") return 0;
  return shareAmounts(totalMinor, split.shares).find((s) => s.personId === personId)?.minor ?? 0;
}
