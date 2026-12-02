"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { queueCalendarSync } from "@/lib/calendar-sync/queue";
import { logActivity, prisma } from "@/lib/db";
import { FormError, handleForm, str, type FormState } from "@/lib/forms";
import { peopleOf } from "@/lib/payee";
import { loadPayActs } from "@/lib/payee-server";
import { pctLabel, readShares, SplitError, type ShareRow } from "@/lib/pay-split";
import { personName } from "@/lib/person-name";

// How an act's pay is split between its people (src/lib/pay-split.ts): the act's default split from its page, and one
// gig's own split from the booking. Any member of staff, as with choosing who a band's invoices go to. Invoices already
// made for a gig follow within a minute: the scheduler voids and replaces the unpaid ones (src/lib/act-invoices.ts).

/** The percentages typed in for these people, checked. */
function sharesFrom(form: FormData, people: { id: string; name: string }[]): ShareRow[] {
  try {
    return readShares(people.map((p) => ({ personId: p.id, name: p.name, value: str(form, `pct_${p.id}`) })));
  } catch (e) {
    if (e instanceof SplitError) throw new FormError(e.message);
    throw e;
  }
}

/** The act's gigs that may be in people's connected calendars (the feed goes back 90 days), whose share line may change. */
async function calendarGigIds(agencyId: string, artistId: string) {
  const since = new Date(Date.now() - 90 * 86_400_000);
  return (await prisma.booking.findMany({ where: { agencyId, artistId, setStart: { gte: since } }, select: { id: true } })).map((b) => b.id);
}

/** "Lena Lead 60%, Max Member 40%", for the activity log. */
function describe(shares: ShareRow[], people: { id: string; name: string }[]) {
  return shares.map((s) => `${people.find((p) => p.id === s.personId)?.name ?? "Someone"} ${pctLabel(s.bp)}`).join(", ");
}

/** The act's default split: "one" puts it all back to the act's payee, "split" saves the percentages for its people. */
export async function saveActPaySplit(artistId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireStaff();
  return handleForm(async () => {
    const act = (await loadPayActs(user.agencyId, [artistId])).get(artistId);
    if (!act) throw new FormError("Act not found");
    const people = peopleOf(act).map((p) => ({ id: p.id, name: personName(p) }));
    if (str(form, "mode") !== "split") {
      if (!act.payShares?.length) return { ok: "Saved." };
      await prisma.actPayShare.deleteMany({ where: { artistId } });
      await logActivity(user, "ARTIST", artistId, "stopped splitting pay", "all to who invoices go to");
      queueCalendarSync(await calendarGigIds(user.agencyId, artistId));
      revalidatePath("/", "layout");
      return { ok: `${act.name}'s pay all goes to one person again.` };
    }
    if (people.length < 2) throw new FormError("Add the act's people first: pay can only be split between two or more.");
    const shares = sharesFrom(form, people);
    await prisma.$transaction([
      prisma.actPayShare.deleteMany({ where: { artistId } }),
      prisma.actPayShare.createMany({ data: shares.map((s) => ({ artistId, personId: s.personId, bp: s.bp })) }),
    ]);
    await logActivity(user, "ARTIST", artistId, "changed how pay is split", describe(shares, people));
    queueCalendarSync(await calendarGigIds(user.agencyId, artistId));
    revalidatePath("/", "layout");
    return { ok: `${act.name}'s pay is now split ${describe(shares, people)}.` };
  });
}

/**
 * One gig's own split: "act" goes back to the act's split, "split" saves percentages for the people playing it (the
 * act's people less anyone off this gig, plus anyone standing in).
 */
export async function saveGigPaySplit(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireStaff();
  return handleForm(async () => {
    const b = await prisma.booking.findFirst({
      where: { id: bookingId, agencyId: user.agencyId },
      select: {
        id: true,
        artistId: true,
        lineup: { select: { personId: true, change: true, person: { select: { id: true, firstName: true, surname: true, alias: true } } } },
        _count: { select: { payShares: true } },
      },
    });
    if (!b?.artistId) throw new FormError("Choose an act for this booking first");
    if (str(form, "mode") !== "split") {
      if (!b._count.payShares) return { ok: "Saved." };
      // Touched, so a gig left out of the pay run comes back to be signed off (src/lib/pay-run.ts gigState).
      await prisma.$transaction([
        prisma.bookingPayShare.deleteMany({ where: { bookingId } }),
        prisma.booking.update({ where: { id: bookingId }, data: { updatedAt: new Date() } }),
      ]);
      await logActivity(user, "BOOKING", bookingId, "pay split for this gig cleared", "back to the act's");
      queueCalendarSync(bookingId);
      revalidatePath(`/bookings/${bookingId}`);
      return { ok: "This gig's pay is split as the act's is again." };
    }
    const act = (await loadPayActs(user.agencyId, [b.artistId])).get(b.artistId);
    if (!act) throw new FormError("Act not found");
    const off = new Set(b.lineup.filter((l) => l.change === "OUT").map((l) => l.personId));
    const playing = [...peopleOf(act).filter((p) => !off.has(p.id)), ...b.lineup.filter((l) => l.change === "IN").map((l) => l.person)].map((p) => ({
      id: p.id,
      name: personName(p),
    }));
    const shares = sharesFrom(form, playing);
    await prisma.$transaction([
      prisma.bookingPayShare.deleteMany({ where: { bookingId } }),
      prisma.bookingPayShare.createMany({ data: shares.map((s) => ({ bookingId, personId: s.personId, bp: s.bp })) }),
      prisma.booking.update({ where: { id: bookingId }, data: { updatedAt: new Date() } }),
    ]);
    await logActivity(user, "BOOKING", bookingId, "pay split for this gig", describe(shares, playing));
    queueCalendarSync(bookingId);
    revalidatePath(`/bookings/${bookingId}`);
    return { ok: `This gig's pay is now split ${describe(shares, playing)}.` };
  });
}
