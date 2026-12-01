import "server-only";
import { randomBytes } from "node:crypto";
import { prisma } from "./db";
import { appUrl } from "./messaging";
import { canQuote, QUOTE_MIN_STARS, reviewerLine, type RatingSummary } from "./reviews";

// The database side of act reviews (see src/lib/reviews.ts).

export function reviewUrl(token: string) {
  return `${appUrl()}/r/${token}`;
}

/** A token looks like one we made (randomBytes(18) as base64url), before touching the database. */
export function looksLikeReviewToken(token: string) {
  return /^[A-Za-z0-9_-]{20,64}$/.test(token);
}

/** Make the customer's review link if the event doesn't have one yet. */
export async function ensureReviewToken(eventId: string) {
  const e = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { reviewToken: true } });
  if (e.reviewToken) return e.reviewToken;
  const token = randomBytes(18).toString("base64url");
  // Only set it if no one else did meanwhile, so two senders never give the customer two links.
  await prisma.event.updateMany({ where: { id: eventId, reviewToken: null }, data: { reviewToken: token } });
  return (await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { reviewToken: true } })).reviewToken!;
}

/** The acts a customer can rate on their event: those on its live gigs (as named in the thank-you email). */
export async function actsToReview(eventId: string) {
  const gigs = await prisma.booking.findMany({
    where: { eventId, archivedAt: null, artistId: { not: null }, status: { notIn: ["CANCELLED", "ENQUIRY"] } },
    select: { artist: { select: { id: true, name: true, photoUrl: true, colour: true } } },
    orderBy: { setStart: "asc" },
  });
  const seen = new Map<string, { id: string; name: string; photoUrl: string; colour: string }>();
  for (const g of gigs) if (g.artist && !seen.has(g.artist.id)) seen.set(g.artist.id, g.artist);
  return [...seen.values()];
}

/** Each act's average stars and number of reviews, by act id. Acts with no reviews aren't in the map. */
export async function ratingsFor(agencyId: string, artistIds: string[]) {
  const out = new Map<string, RatingSummary>();
  const ids = [...new Set(artistIds)];
  if (!ids.length) return out;
  const rows = await prisma.actReview.groupBy({
    by: ["artistId"],
    where: { agencyId, artistId: { in: ids } },
    _avg: { rating: true },
    _count: { _all: true },
  });
  for (const r of rows) if (r._count._all > 0 && r._avg.rating != null) out.set(r.artistId, { average: r._avg.rating, count: r._count._all });
  return out;
}

export type ReviewQuote = { text: string; rating: number; who: string };

/** Up to `perAct` comments for each act that we can show other customers: the best and newest first. */
export async function quotesFor(agencyId: string, artistIds: string[], perAct = 2) {
  const out = new Map<string, ReviewQuote[]>();
  const ids = [...new Set(artistIds)];
  if (!ids.length || perAct <= 0) return out;
  const rows = await prisma.actReview.findMany({
    where: { agencyId, artistId: { in: ids }, canShare: true, hiddenAt: null, rating: { gte: QUOTE_MIN_STARS }, comment: { not: "" } },
    include: { event: { select: { type: true, date: true } } },
    orderBy: [{ rating: "desc" }, { createdAt: "desc" }],
    take: ids.length * perAct * 4,
  });
  for (const r of rows) {
    if (!canQuote(r)) continue;
    const list = out.get(r.artistId) ?? [];
    if (list.length >= perAct) continue;
    list.push({ text: r.comment, rating: r.rating, who: reviewerLine({ name: r.name, eventType: r.event.type, eventDate: r.event.date }) });
    out.set(r.artistId, list);
  }
  return out;
}
