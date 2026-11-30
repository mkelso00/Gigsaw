import "server-only";
import { Prisma } from "@prisma/client";
import { actBookingCounts } from "./archive";
import { removeCalendarsOfLogins } from "./calendar-sync";
import { prisma } from "./db";

// Removing an act: gone from every picker, list and search for good. An act with no bookings is deleted; one with
// bookings is archived instead (Artist.archivedAt), so its past gigs, pay and invoices keep its name. An act with
// gigs still to come is kept: they need cancelling or another act first.

export type ActRemoval = { done: "DELETED" | "ARCHIVED"; name: string } | { done: "KEPT"; name: string; why: string };

/** Only acts that haven't been removed: add to every query that offers acts to choose from. */
export const LIVE_ACT = { archivedAt: null } as const;

export async function removeAct(agencyId: string, artistId: string, now = new Date()): Promise<ActRemoval | null> {
  const act = await prisma.artist.findFirst({ where: { id: artistId, agencyId }, select: { id: true, name: true } });
  if (!act) return null;
  const upcoming = await prisma.booking.count({ where: { artistId, setStart: { gte: now }, status: { not: "CANCELLED" }, archivedAt: null } });
  if (upcoming) {
    return {
      done: "KEPT",
      name: act.name,
      why: `${act.name} has ${upcoming} upcoming booking${upcoming === 1 ? "" : "s"}. Cancel ${upcoming === 1 ? "it" : "them"} or give ${upcoming === 1 ? "it" : "them"} another act first.`,
    };
  }
  // The act's own app login goes either way (with its connected calendar). A login that also belongs to a person
  // in other acts is kept, just no longer tied to this act.
  await removeCalendarsOfLogins({ artistId, role: "ARTIST", personId: null });
  const logins = { artistId, role: "ARTIST" };
  if (!(await actBookingCounts(prisma, artistId)).total) {
    try {
      await prisma.$transaction([
        prisma.user.deleteMany({ where: { ...logins, personId: null } }),
        prisma.user.updateMany({ where: logins, data: { artistId: null } }),
        prisma.artist.delete({ where: { id: artistId } }),
      ]);
      return { done: "DELETED", name: act.name };
    } catch (e) {
      // Something else still points at it (an invoice, a reply to an availability ask): archive it instead.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && (e.code === "P2003" || e.code === "P2014"))) throw e;
    }
  }
  await prisma.$transaction([
    prisma.user.deleteMany({ where: { ...logins, personId: null } }),
    prisma.user.updateMany({ where: logins, data: { artistId: null } }),
    prisma.artist.update({ where: { id: artistId }, data: { archivedAt: now } }),
    // Off the venues' weekly rota too, so no new gigs are made for it.
    prisma.venueSlot.updateMany({ where: { artistId }, data: { artistId: null } }),
  ]);
  return { done: "ARCHIVED", name: act.name };
}

/** Bring a removed act back into the pickers (its login, if it had one, is set up again from its page). */
export async function restoreAct(agencyId: string, artistId: string) {
  const r = await prisma.artist.updateMany({ where: { id: artistId, agencyId, archivedAt: { not: null } }, data: { archivedAt: null } });
  return r.count === 1;
}

/** Acts this person is the only member of (their solo acts), to remove with them. */
export async function soloActsOf(agencyId: string, personId: string) {
  const acts = await prisma.artist.findMany({
    where: { agencyId, archivedAt: null, members: { some: { personId } } },
    select: { id: true, name: true, _count: { select: { members: true, partActs: true } } },
  });
  return acts.filter((a) => a._count.members === 1 && a._count.partActs === 0).map((a) => ({ id: a.id, name: a.name }));
}
