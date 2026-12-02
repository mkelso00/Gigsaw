import "server-only";
import { prisma } from "./db";
import { actTree } from "./people";
import { actLoginFillsIn, legalName, payeeDetails, payeeOf, peopleOf, type PayAct, type PayPerson } from "./payee";
import type { PayeeDetails } from "./act-invoice-rules";
import { gigSplit, shareAmounts, type GigSplit, type LineupChange, type ShareRow } from "./pay-split";
import { personName } from "./person-name";

// Loading acts with their people's pay details, to work out who their invoices go to and whose details a
// login fills in. The rules themselves are in ./payee.ts.

export const PERSON_PAY_SELECT = {
  id: true,
  firstName: true,
  surname: true,
  alias: true,
  email: true,
  phone: true,
  address: true,
  bankAccountName: true,
  bankSortCode: true,
  bankAccountNumber: true,
  vatRegistered: true,
  vatNumber: true,
  niNumber: true,
  detailsCompletedAt: true,
  selfBillingAgreedAt: true,
  selfBillingAgreedText: true,
} as const;

export const ACT_PAY_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  address: true,
  bankAccountName: true,
  bankSortCode: true,
  bankAccountNumber: true,
  vatRegistered: true,
  vatNumber: true,
  niNumber: true,
  detailsCompletedAt: true,
  selfBillingAgreedAt: true,
  selfBillingAgreedText: true,
  leadPersonId: true,
} as const;

/** prisma, or the client inside a transaction (only reads are made here). Everything goes through it: a read on
 * prisma itself in the middle of a transaction needs a second connection, and with a few at once the pool runs out. */
type Db = Pick<typeof prisma, "artist" | "actLink" | "person">;

/** These acts (in one agency) with everyone's pay details, by id. Acts in another agency are left out. */
export async function loadPayActs(agencyId: string, actIds: string[], db: Db = prisma): Promise<Map<string, PayAct>> {
  const ids = [...new Set(actIds)];
  const out = new Map<string, PayAct>();
  if (!ids.length) return out;
  const tree = await actTree(agencyId, db);
  const parts = new Map(ids.map((id) => [id, [...tree.withParts([id])].filter((x) => x !== id)]));
  const all = [...new Set([...ids, ...[...parts.values()].flat()])];
  const rows = await db.artist.findMany({
    where: { id: { in: all }, agencyId },
    select: {
      ...ACT_PAY_SELECT,
      members: { select: { person: { select: PERSON_PAY_SELECT } }, orderBy: { person: { firstName: "asc" } } },
      payShares: { select: { personId: true, bp: true } },
    },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const members = (id: string): PayPerson[] => byId.get(id)?.members.map((m) => m.person) ?? [];
  for (const id of ids) {
    const a = byId.get(id);
    if (!a) continue;
    const { members: _m, ...act } = a;
    out.set(id, { ...act, members: members(id), partPeople: (parts.get(id) ?? []).flatMap(members) });
  }
  return out;
}

/** These people (in one agency) with their pay details, by id: stand-ins, who aren't in the act. */
export async function loadPayPeople(agencyId: string, ids: string[], db: Db = prisma): Promise<Map<string, PayPerson>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const rows = await db.person.findMany({ where: { id: { in: unique }, agencyId }, select: PERSON_PAY_SELECT });
  return new Map(rows.map((p) => [p.id, p]));
}

/** One person's share of a gig's pay, with their amount and the details their invoice is made out with. */
export type SharePayee = { personId: string; bp: number; replaces: string | null; netMinor: number; payee: PayeeDetails };

/** A gig's pay split (src/lib/pay-split.ts) with each share's amount and payee details. */
export type PaySplit = Exclude<GigSplit, { kind: "split" }> | { kind: "split"; source: "gig" | "act"; shares: SharePayee[] };

/** What splitFor needs of a gig: its own split and its line-up. */
export type SplitGig = { payShares: ShareRow[]; lineup: LineupChange[] };

/**
 * The pay split for one gig of this act, for `totalMinor` (the act's fee): see src/lib/pay-split.ts. `others` has the
 * pay details of anyone on the gig who isn't in the act (stand-ins: loadPayPeople). Shares are in name order.
 */
export function splitFor(act: PayAct, gig: SplitGig, totalMinor: number, others: Map<string, PayPerson> = new Map()): PaySplit {
  const people = new Map(peopleOf(act).map((p) => [p.id, p]));
  const find = (id: string) => people.get(id) ?? others.get(id);
  const split = gigSplit({
    actShares: act.payShares ?? [],
    gigShares: gig.payShares,
    actPeople: [...people.keys()],
    lineup: gig.lineup,
    nameOf: (id) => {
      const p = find(id);
      return p ? personName(p) : "Someone no longer in Gigsaw";
    },
  });
  if (split.kind !== "split") return split;
  const known = split.shares.flatMap((s) => {
    const person = find(s.personId);
    return person ? [{ ...s, person }] : [];
  });
  if (known.length !== split.shares.length) {
    return { kind: "problem", source: split.source, reason: "Someone with a share of the pay is no longer in Gigsaw. Change the pay split." };
  }
  const byName = (a: { person: PayPerson }, b: { person: PayPerson }) => legalName(a.person).localeCompare(legalName(b.person), "en-GB");
  return {
    kind: "split",
    source: split.source,
    shares: shareAmounts(totalMinor, known)
      .sort(byName)
      .map((s) => ({
        personId: s.personId,
        bp: s.bp,
        replaces: s.replaces,
        netMinor: s.minor,
        payee: payeeDetails(act, { kind: "person", person: s.person }),
      })),
  };
}

/** Who this act's invoices go to, with their details, or null while staff haven't chosen (see payeeOf). */
export function payeeFor(act: PayAct) {
  const payee = payeeOf(act);
  return payee ? payeeDetails(act, payee) : null;
}

export type PayHolder = (PayPerson & { kind: "person"; name: string }) | (Omit<PayAct, "members" | "partPeople" | "leadPersonId"> & { kind: "act" });

/**
 * Whose pay details this login fills in. A person's login: their own (when they're in an act). An act's own
 * login: its only person's when it has exactly one, nobody's when a band's lead gives their own, otherwise
 * the act's own (see actLoginFillsIn).
 */
export async function payHoldersFor(user: { artistId: string | null; personId: string | null; agencyId: string }): Promise<PayHolder[]> {
  if (user.personId) {
    const p = await prisma.person.findFirst({ where: { id: user.personId, agencyId: user.agencyId, acts: { some: {} } }, select: PERSON_PAY_SELECT });
    return p ? [{ ...p, kind: "person", name: personName(p) }] : [];
  }
  if (!user.artistId) return [];
  const act = (await loadPayActs(user.agencyId, [user.artistId])).get(user.artistId);
  if (!act) return [];
  const fills = actLoginFillsIn(act);
  if (!fills) return [];
  if (fills.kind === "person") return [{ ...fills.person, kind: "person", name: personName(fills.person) }];
  const { members: _m, partPeople: _p, leadPersonId: _l, ...own } = act;
  return [{ ...own, kind: "act" }];
}
