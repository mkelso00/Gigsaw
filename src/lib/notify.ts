import "server-only";
import type { Booking, Venue } from "@prisma/client";
import { describeChanges, type BookingSnapshot, type Change } from "./changes";
import { prisma } from "./db";
import { appUrl, sendEmail, sendPush, sendSms } from "./messaging";
import { messageFor } from "./message-templates";
import { groupByRecipient, recipientsForGigs } from "./people";
import { dealBreakdown } from "./money";
import { formatDate, localTime } from "./time";

export function snapshotOf(b: Booking & { venue: Pick<Venue, "name"> | null }): BookingSnapshot {
  return {
    status: b.status,
    timezone: b.timezone,
    arriveBy: b.arriveBy,
    soundcheckAt: b.soundcheckAt,
    setStart: b.setStart,
    setEnd: b.setEnd,
    lastDay: b.lastDay,
    venueName: b.venue?.name ?? null,
    artistFeeMinor: dealBreakdown(b).artistMinor,
    currency: b.currency,
  };
}

/**
 * Compare a booking before and after an edit and, if anything the artist cares about changed,
 * email and text them. Returns the changes (empty if nothing relevant changed).
 * Skips demo data, enquiries (artists don't see those) and gigs that are already over.
 */
export async function notifyArtistIfChanged(before: BookingSnapshot, bookingId: string): Promise<Change[]> {
  const b = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: {
      venue: { select: { name: true } },
      artist: { select: { name: true } },
      agent: { select: { email: true, name: true } },
      agency: { include: { settings: true } },
    },
  });
  if (!b) return [];
  const all = describeChanges(before, snapshotOf(b));
  // Status steps like hold → pending don't concern the artist; confirmed and cancelled do.
  // Being confirmed has its own "You're booked" message (confirmations.ts); cancellations are told here.
  const changes = all.filter(([k, , to]) => k !== "Status" || to === "Cancelled");
  if (!changes.length || b.demo) return changes;
  // Acts aren't involved until the gig is offered to them.
  const notYet = ["ENQUIRY", "PENDING"];
  if (notYet.includes(b.status) && notYet.includes(before.status)) return changes;
  if (b.setStart.getTime() < Date.now() - 6 * 3_600_000) return changes;

  const tz = b.timezone;
  const agencyName = b.agency.settings?.agencyName || b.agency.name;
  const where = b.venue?.name ?? "your booking";
  const cancelled = b.status === "CANCELLED" && before.status !== "CANCELLED";
  const title = cancelled ? `Cancelled: ${where}, ${formatDate(b.arriveBy, tz)}` : `Your booking at ${where} has changed`;
  const base = { kind: "BOOKING_CHANGE" as const, agencyId: b.agencyId, bookingId: b.id };
  const replyTo = b.agent?.email || b.agency.settings?.agencyEmail;

  if (!b.artistId || !b.artist) return changes;
  const act = b.artist;
  const recipients = (await recipientsForGigs([b])).get(b.id) ?? [];
  for (const r of recipients) {
    // A stand-in on this one gig never sees the act's fee, so a fee change on its own isn't news to them.
    const shown = r.standIn ? changes.filter(([k]) => k !== "Your fee") : changes;
    if (!shown.length) continue;
    // Cancellations always go out; other changes follow the business's Notifications settings.
    const t = messageFor(b.agency.settings?.messageTemplates, "GIG_CHANGE", {
      first_name: r.firstName,
      act: act.name,
      venue: where,
      date: formatDate(b.arriveBy, tz),
      time: localTime(b.arriveBy, tz),
      business: agencyName,
    });
    if (!cancelled && !t.on) continue;
    const whose = r.isMember ? `${act.name}'s` : "your";
    const link = r.userId ? `${appUrl()}/app/gigs/${b.id}` : null;
    if (r.userId) {
      await sendPush({
        ...base,
        userId: r.userId,
        payload: { title, body: shown.map(([k, , v]) => `${k}: ${v || "none"}`).join(" · "), url: `/app/gigs/${b.id}`, tag: `change-${b.id}` },
      });
    }
    for (const to of r.emails) {
      await sendEmail({
        ...base,
        to,
        replyTo,
        subject: (!cancelled && t.subject) || title,
        email: {
          brand: agencyName,
          preheader: shown.map(([k, , v]) => `${k}: ${v}`).join(" · "),
          title,
          intro: cancelled
            ? `Hi ${r.firstName}, ${r.isMember ? `${act.name}'s booking` : "this booking"} has been cancelled.`
            : (t.intro ?? `Hi ${r.firstName}, ${agencyName} has updated ${whose} booking. Here's what's different:`),
          changes: shown,
          rows: cancelled
            ? []
            : [
                ...(r.isMember ? ([["Act", act.name]] as [string, string][]) : []),
                ["Venue", where],
                ["Date", formatDate(b.arriveBy, tz)],
                ["Arrive by", localTime(b.arriveBy, tz)],
                ["On stage", `${localTime(b.setStart, tz)}${b.setEnd ? ` to ${localTime(b.setEnd, tz)}` : ""}`],
              ],
          cta: link ? { label: "Open in Gigsaw", url: link } : undefined,
          outro: `Questions? Reply to this email to reach ${b.agent?.name ?? agencyName}.`,
        },
      });
    }
    if (r.phone) {
      const summary = shown.map(([k, from, to]) => `${k} ${from || "none"} → ${to || "none"}`).join("; ");
      await sendSms({
        ...base,
        to: r.phone,
        text: `${agencyName}: ${cancelled ? "CANCELLED" : "Booking change"}${r.isMember ? ` (${act.name})` : ""} at ${where}, ${formatDate(b.arriveBy, tz)}. ${summary}.${link ? ` ${link}` : ""}`,
      });
    }
  }
  return changes;
}

/** One message per artist listing the new gigs they've been booked for. */
export async function notifyArtistsOfNewGigs(bookingIds: string[]) {
  if (!bookingIds.length) return 0;
  const bookings = await prisma.booking.findMany({
    // Offers (awaiting confirmation) go out separately; pending gigs aren't the act's business yet.
    where: { id: { in: bookingIds }, demo: false, artistId: { not: null }, status: { in: ["HOLD", "CONFIRMED", "SETTLED"] } },
    include: {
      venue: { select: { name: true } },
      artist: { select: { name: true } },
      agent: { select: { email: true, name: true } },
      agency: { include: { settings: true } },
    },
    orderBy: { arriveBy: "asc" },
  });
  const recipients = await recipientsForGigs(bookings);
  const byRecipient = groupByRecipient(bookings, recipients);

  let sent = 0;
  for (const { to: r, gigs } of byRecipient.values()) {
    const first = gigs[0];
    const agencyName = first.agency.settings?.agencyName || first.agency.name;
    const named = r.isMember || new Set(gigs.map((g) => g.artistId)).size > 1;
    const line = (b: (typeof gigs)[number]) =>
      `${formatDate(b.arriveBy, b.timezone)}: ${named ? `${b.artist!.name} at ` : ""}${b.venue?.name ?? "venue to be confirmed"}, ${localTime(b.setStart, b.timezone)}${b.setEnd ? `–${localTime(b.setEnd, b.timezone)}` : ""} (arrive ${localTime(b.arriveBy, b.timezone)})`;
    const n = gigs.length;
    const t = messageFor(first.agency.settings?.messageTemplates, "GIG_CHANGE", {
      first_name: r.firstName,
      act: first.artist?.name,
      venue: first.venue?.name ?? "the venue",
      date: formatDate(first.arriveBy, first.timezone),
      time: localTime(first.arriveBy, first.timezone),
      business: agencyName,
    });
    if (!t.on) continue;
    const title =
      n === 1 ? `New booking: ${first.venue?.name ?? "booked"}, ${formatDate(first.arriveBy, first.timezone)}` : `You've been booked for ${n} bookings`;
    const link = r.userId ? `${appUrl()}/app` : null;
    const base = { kind: "BOOKING_CHANGE" as const, agencyId: first.agencyId, bookingId: n === 1 ? first.id : null };
    if (r.userId) await sendPush({ ...base, userId: r.userId, payload: { title, body: line(first), url: "/app", tag: `new-${first.id}` } });
    for (const to of r.emails) {
      await sendEmail({
        ...base,
        to,
        replyTo: first.agent?.email || first.agency.settings?.agencyEmail,
        subject: t.subject ?? title,
        email: {
          brand: agencyName,
          preheader: line(first),
          title,
          intro: t.intro ?? `Hi ${r.firstName}, ${agencyName} has booked you for:`,
          rows: gigs.slice(0, 40).map((b) => [formatDate(b.arriveBy, b.timezone), line(b).split(": ").slice(1).join(": ")]),
          cta: link ? { label: "See your bookings", url: link } : undefined,
          outro: "Times are the venue's local time. Reply to this email if anything doesn't work for you.",
        },
      });
    }
    if (r.phone) {
      await sendSms({
        ...base,
        to: r.phone,
        text: `${agencyName}: ${n === 1 ? "new booking" : `${n} new bookings`} booked. ${n === 1 ? line(first) : `First: ${line(first)}`}.${link ? ` ${link}` : ""}`,
      });
    }
    sent++;
  }
  return sent;
}
