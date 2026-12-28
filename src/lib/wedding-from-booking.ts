import "server-only";
import { randomBytes } from "node:crypto";
import { logActivity, prisma } from "./db";
import { defaultTasks } from "./event-plan";

// A booking made with the type Wedding (New booking, or the quick pop-up) becomes a wedding of its own, with that act
// on it: the wedding page, the couple's planner, the wedding emails and a place under Wedding bookings. Before, it was
// only a venue gig labelled Wedding, which looked like a wedding but had none of that.

export const isWeddingType = (eventType: string) => eventType === "WEDDING";

/** Make the wedding a new Wedding booking goes on, and return its id. */
export async function weddingForBooking(
  user: { id: string; agencyId: string },
  b: {
    eventName: string;
    promoterId: string | null;
    venueId: string | null;
    date: string;
    lastDay?: string | null;
    timezone: string;
    agentId: string | null;
    demo?: boolean;
  },
) {
  const customer = b.promoterId ? await prisma.contact.findFirst({ where: { id: b.promoterId, agencyId: user.agencyId }, select: { name: true } }) : null;
  const name = b.eventName.trim() || (customer ? `${customer.name}'s wedding` : "Wedding");
  const e = await prisma.event.create({
    data: {
      agencyId: user.agencyId,
      name,
      type: "WEDDING",
      date: b.date,
      endDate: b.lastDay ?? null,
      timezone: b.timezone,
      customerId: b.promoterId,
      venueId: b.venueId,
      agentId: b.agentId,
      demo: !!b.demo,
      plannerToken: randomBytes(18).toString("base64url"),
      tasks: { create: defaultTasks("WEDDING", b.date) },
    },
    select: { id: true, name: true },
  });
  await logActivity(user, "EVENT", e.id, "created (from a Wedding booking)", e.name);
  return e;
}
