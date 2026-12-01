// An act's line-up for one booking (BookingLineup): members off this gig (OUT) and stand-ins on it (IN).
// Everyone else in the act plays as usual. Plain functions, no database.

import type { Prisma } from "@prisma/client";

export type LineupChange = { personId: string; change: string };

/**
 * Whether a login sees a gig: a stand-in on it does; a member off it doesn't; otherwise it's down to the acts
 * the login can see (actIdsFor). An act's own login (no person) just goes by its acts.
 */
export function onGig(gig: { artistId: string | null; lineup?: LineupChange[] }, actIds: Iterable<string>, personId: string | null) {
  const mine = personId ? gig.lineup?.find((l) => l.personId === personId) : undefined;
  if (mine?.change === "IN") return true;
  if (mine?.change === "OUT") return false;
  return !!gig.artistId && [...actIds].includes(gig.artistId);
}

/** The same as a database filter on bookings: the login's acts' gigs, less ones they're off, plus ones they stand in on. */
export function gigsForLogin(actIds: string[], personId: string | null): Prisma.BookingWhereInput {
  if (!personId) return { artistId: { in: actIds } };
  return {
    OR: [{ artistId: { in: actIds }, NOT: { lineup: { some: { personId, change: "OUT" } } } }, { lineup: { some: { personId, change: "IN" } } }],
  };
}

type NamedPerson = { id: string; firstName: string; surname: string; alias: string };
const nameOf = (p: NamedPerson) => p.alias.trim() || `${p.firstName} ${p.surname}`.trim();

/** What a gig needs loaded to say who's playing (playingOn): the act's people, those of acts inside it, and its line-up changes. */
export const PLAYING_SELECT = {
  artist: {
    select: {
      name: true,
      members: { select: { person: { select: { id: true, firstName: true, surname: true, alias: true } } } },
      partActs: { select: { child: { select: { members: { select: { person: { select: { id: true, firstName: true, surname: true, alias: true } } } } } } } },
    },
  },
  lineup: { select: { change: true, person: { select: { id: true, firstName: true, surname: true, alias: true } } } },
} as const;

type PlayingGig = {
  artist: {
    members: { person: NamedPerson }[];
    partActs?: { child: { members: { person: NamedPerson }[] } }[];
  } | null;
  lineup?: { change: string; person: NamedPerson }[];
};

/**
 * Who's playing a gig, by name: the act's people (and the people in acts inside it, for a band made of acts),
 * less anyone off this gig, plus anyone standing in, marked as such. Empty for a gig with no act.
 */
export function playingOn(gig: PlayingGig): string[] {
  if (!gig.artist) return [];
  const people = new Map<string, NamedPerson>();
  for (const m of gig.artist.members ?? []) people.set(m.person.id, m.person);
  for (const part of gig.artist.partActs ?? []) for (const m of part.child.members) people.set(m.person.id, m.person);
  const out = new Set((gig.lineup ?? []).filter((l) => l.change === "OUT").map((l) => l.person.id));
  const names = [...people.values()].filter((p) => !out.has(p.id)).map(nameOf);
  const ins = (gig.lineup ?? []).filter((l) => l.change === "IN" && !people.has(l.person.id)).map((l) => `${nameOf(l.person)} (standing in)`);
  return [...names, ...ins];
}
