import "server-only";
import { logActivity, prisma } from "@/lib/db";
import { NEW_ACCEPTED } from "@/lib/proposals";

/**
 * A newly accepted proposal stops being flagged as new (menu, dashboard, Accepted tab) once someone in the team opens
 * it or the wedding it booked: there's no button to press. Called as those pages load. Returns whether anything changed.
 */
export async function markAcceptedSeen(user: { id: string; agencyId: string | null }, by: { quoteId: string } | { eventId: string }) {
  if (!user.agencyId) return false;
  const where = { agencyId: user.agencyId, ...NEW_ACCEPTED, ...("quoteId" in by ? { id: by.quoteId } : { eventId: by.eventId }) };
  const seen = await prisma.quote.findMany({ where, select: { id: true } });
  if (!seen.length) return false;
  await prisma.quote.updateMany({ where: { id: { in: seen.map((q) => q.id) }, dealtWithAt: null }, data: { dealtWithAt: new Date(), dealtWithById: user.id } });
  for (const q of seen) await logActivity(user, "QUOTE", q.id, "opened the accepted proposal");
  return true;
}
