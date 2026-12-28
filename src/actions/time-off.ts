"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { formatRange } from "@/lib/availability";
import { getSettings, logActivity, prisma } from "@/lib/db";
import { FormError, handleForm, str, type FormState } from "@/lib/forms";
import { localDateKey } from "@/lib/time";
import { checkTimeOffRange } from "@/lib/time-off";

// Team members' time off, booked by anyone in the office so everyone can see on the calendar who is on and who is off.

/** Book time off for a team member (yourself, or someone else in the team). */
export async function addTimeOff(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireStaff();
  return handleForm(async () => {
    const userId = str(form, "userId") || user.id;
    const who = await prisma.user.findFirst({
      where: { id: userId, agencyId: user.agencyId, role: { in: ["ADMIN", "AGENT"] } },
      select: { id: true, name: true },
    });
    if (!who) throw new FormError("Choose someone in your team");
    const settings = await getSettings(user.agencyId);
    const range = checkTimeOffRange(str(form, "startDate"), str(form, "endDate"), localDateKey(new Date(), settings.defaultTimezone));
    if ("error" in range) throw new FormError(range.error);
    const note = str(form, "note").slice(0, 200);
    // Saving twice (a double click, or the same dates again) shouldn't list it twice.
    const same = await prisma.staffTimeOff.findFirst({ where: { agencyId: user.agencyId, userId: who.id, ...range }, select: { id: true } });
    if (same) await prisma.staffTimeOff.update({ where: { id: same.id }, data: { note } });
    else await prisma.staffTimeOff.create({ data: { agencyId: user.agencyId, userId: who.id, ...range, note, createdById: user.id } });
    await logActivity(user, "USER", who.id, "booked time off", `${formatRange(range.startDate, range.endDate)}${note ? ` (${note})` : ""}`);
    revalidatePath("/", "layout");
    return { ok: `${who.id === user.id ? "You're" : `${who.name} is`} off ${formatRange(range.startDate, range.endDate)}. It's on the calendar.` };
  });
}

export async function removeTimeOff(id: string) {
  const user = await requireStaff();
  const row = await prisma.staffTimeOff.findFirst({ where: { id, agencyId: user.agencyId }, include: { user: { select: { name: true } } } });
  if (!row) return;
  await prisma.staffTimeOff.delete({ where: { id: row.id } });
  await logActivity(user, "USER", row.userId, "removed time off", formatRange(row.startDate, row.endDate));
  revalidatePath("/", "layout");
}
