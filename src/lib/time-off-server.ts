import "server-only";
import { prisma } from "./db";
import type { TimeOffEntry } from "./time-off";

/** Team time off that touches these dates (inclusive), earliest first. */
export async function timeOffBetween(agencyId: string, from: string, to: string): Promise<TimeOffEntry[]> {
  const rows = await prisma.staffTimeOff.findMany({
    where: { agencyId, startDate: { lte: to }, endDate: { gte: from } },
    include: { user: { select: { name: true } } },
    orderBy: [{ startDate: "asc" }, { createdAt: "asc" }],
  });
  return rows.map((r) => ({ id: r.id, userId: r.userId, name: r.user.name, startDate: r.startDate, endDate: r.endDate, note: r.note }));
}
