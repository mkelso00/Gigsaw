import "server-only";
import type { Prisma, Settings } from "@prisma/client";
import { punctuality, summariseArrival, type ArrivalSummary } from "./arrival";
import { BOOKING_STATUSES, DEAL_TYPES, CURRENCIES, EVENT_TYPES, BOOKING_STATUS_LABELS, NEEDS_ACT } from "./constants";
import { NEW_CONTACT } from "./client-recipient";
import { logActivity, prisma } from "./db";
import { FormError, int, num, oneOf, optStr, normaliseTags, required, str } from "./forms";
import { isEmail } from "./messaging";
import { personName } from "./person-name";
import { toMinor } from "./money";
import { queueCalendarSync } from "./calendar-sync/queue";
import { readLastDay } from "./multi-day";
import { buildSchedule } from "./schedule";
import { isValidTimeZone, localDateKey, minutesBefore, zonedToUtc } from "./time";

export const bookingListInclude = {
  artist: { select: { id: true, name: true, colour: true } },
  venue: { select: { id: true, name: true, city: true, latitude: true, longitude: true, timezone: true } },
  checkIns: { select: { kind: true, at: true, source: true, distanceM: true, etaMinutes: true } },
} satisfies Prisma.BookingInclude;

type ArrivalSource = {
  status: string;
  arriveBy: Date;
  setStart: Date;
  setEnd: Date | null;
  venue: { latitude: number | null; longitude: number | null } | null;
  checkIns: { kind: string; at: Date; source: string; distanceM: number | null; etaMinutes: number | null }[];
};

export function arrivalFor(b: ArrivalSource, settings: Settings, now = new Date()): ArrivalSummary {
  return summariseArrival({
    status: b.status,
    arriveBy: b.arriveBy,
    setStart: b.setStart,
    setEnd: b.setEnd,
    checkIns: b.checkIns,
    venueHasLocation: !!b.venue && b.venue.latitude !== null && b.venue.longitude !== null,
    now,
    graceMinutes: settings.lateGraceMinutes,
    geofenceMetres: settings.geofenceMetres,
  });
}

/** The date of the gig, taken from the call time in the venue's time zone. */
export function gigDateKey(b: { arriveBy: Date; timezone: string }) {
  return localDateKey(b.arriveBy, b.timezone);
}

/**
 * The next free reference, e.g. GS-0232. Counts every booking the agency has ever had, archived
 * ones included (they keep their numbers), and compares the numbers as numbers so GS-10000
 * comes after GS-9999.
 */
async function nextReference(agencyId: string, db: Db): Promise<string> {
  return referenceAfter(await highestReference(agencyId, db), 1);
}

/** The highest booking number an agency has used (archived bookings included). Pass a transaction to read inside it. */
export async function highestReference(agencyId: string, db: Pick<typeof prisma, "$queryRaw"> = prisma): Promise<number> {
  const [row] = await db.$queryRaw<{ n: number | null }[]>`
    SELECT MAX(NULLIF(regexp_replace(reference, '[^0-9]', '', 'g'), '')::bigint)::int AS n FROM "Booking" WHERE "agencyId" = ${agencyId}`;
  return row?.n ?? 0;
}

/** The reference `step` numbers after `highest`, e.g. referenceAfter(231, 1) is "GS-0232". */
export function referenceAfter(highest: number, step: number) {
  return `GS-${String(highest + step).padStart(4, "0")}`;
}

/** The client, or a transaction. */
type Db = Pick<typeof prisma, "booking" | "$queryRaw">;

/**
 * Inside a transaction (`db`), a clash on the number fails the whole transaction, so the caller
 * retries it (see isReferenceClash). Outside one, the act's connected calendars are brought up to
 * date; inside one, the caller does that (queueCalendarSync) once the transaction has committed.
 */
export async function createBookingWithReference(agencyId: string, data: Omit<Prisma.BookingUncheckedCreateInput, "reference" | "agencyId">, db: Db = prisma) {
  // Retry if two people create a booking at the same moment and grab the same number.
  for (let attempt = 0; attempt < (db === prisma ? 5 : 1); attempt++) {
    try {
      const booking = await db.booking.create({ data: { ...data, agencyId, reference: await nextReference(agencyId, db) } });
      if (db === prisma) queueCalendarSync(booking.id);
      return booking;
    } catch (e) {
      if (db !== prisma || !isReferenceClash(e)) throw e;
    }
  }
  throw new Error("Could not allocate a booking reference");
}

/** Rows saved per insert when making many bookings at once. */
const INSERT_BATCH = 100;

/**
 * Many new bookings in one go (copies to many dates, a booking every week). The numbers are taken
 * together inside one transaction, the rows saved a batch at a time, and the calendars brought up
 * to date once it has committed. If someone else takes one of the numbers at that moment, the
 * whole lot rolls back and is tried again, so it's all or nothing. Returned in the order given.
 */
export async function createBookingsWithReferences(agencyId: string, rows: Omit<Prisma.BookingCreateManyInput, "reference" | "agencyId">[]) {
  if (!rows.length) return [];
  for (let attempt = 0; ; attempt++) {
    try {
      const made = await prisma.$transaction(
        async (tx) => {
          const highest = await highestReference(agencyId, tx);
          const out: { id: string; reference: string }[] = [];
          for (let i = 0; i < rows.length; i += INSERT_BATCH) {
            const data = rows.slice(i, i + INSERT_BATCH).map((r, j) => ({ ...r, agencyId, reference: referenceAfter(highest, i + j + 1) }));
            out.push(...(await tx.booking.createManyAndReturn({ data, select: { id: true, reference: true } })));
          }
          return out;
        },
        { timeout: 60_000 },
      );
      // Put back in the order given (the numbers were handed out in that order).
      const order = (ref: string) => Number(ref.replace(/\D/g, ""));
      made.sort((a, b) => order(a.reference) - order(b.reference));
      queueCalendarSync(made.map((b) => b.id));
      return made;
    } catch (e) {
      if (attempt >= 4 || !isReferenceClash(e)) throw e;
    }
  }
}

/** Two bookings saved at the same moment took the same reference number. */
export const isReferenceClash = (e: unknown) => (e as { code?: string }).code === "P2002";

/**
 * Whether a gig in this status must have an act. A wedding or event's gig can be On hold without one: a
 * proposal line with "act to be confirmed" is held until the wedding is booked, and staff must be able to
 * edit it meanwhile without making it Pending, as if it were booked already.
 */
export function needsAct(status: string, inEvent: boolean) {
  return NEEDS_ACT.includes(status as (typeof NEEDS_ACT)[number]) && !(inEvent && status === "HOLD");
}

/** Why a booking can't be saved without a venue, and what to do. */
export const VENUE_NEEDED = "Choose a venue. Not listed (e.g. a private address)? Add it under Venues first, then book it.";

/**
 * Turn the booking form into database fields.
 * Times are entered as wall-clock times in the venue's time zone. The date is the day of the
 * call time. Each later time that is earlier on the clock than the one before it rolls into
 * the next day (e.g. arrive 22:00, on stage 01:00).
 * Every linked record (artist, venue, promoter, agent) must belong to the same agency.
 */
export async function parseBookingForm(form: FormData, settings: Settings, agencyId: string, opts: { inEvent?: boolean; requireVenue?: boolean } = {}) {
  // The act can be left empty while the gig is being set up (Pending), or kept On hold for a wedding or event.
  const artistId = optStr(form, "artistId");
  const artist = artistId ? await prisma.artist.findFirst({ where: { id: artistId, agencyId } }) : null;
  if (artistId && !artist) throw new FormError("That act no longer exists");
  const status = oneOf(str(form, "status"), BOOKING_STATUSES, "PENDING");
  if (!artist && needsAct(status, !!opts.inEvent)) {
    throw new FormError(`Choose an act to make it ${BOOKING_STATUS_LABELS[status]}. Leave it Pending until you've picked one.`);
  }

  const venueId = optStr(form, "venueId");
  const venue = venueId ? await prisma.venue.findFirst({ where: { id: venueId, agencyId } }) : null;
  if (venueId && !venue) throw new FormError("That venue no longer exists");
  // Every gig made from the booking forms has a venue (a wedding or event's gigs use the event's place).
  if (!venueId && opts.requireVenue && !opts.inEvent) throw new FormError(VENUE_NEEDED);

  const promoterId = optStr(form, "promoterId");
  if (promoterId && !(await prisma.contact.findFirst({ where: { id: promoterId, agencyId }, select: { id: true } }))) {
    throw new FormError("That promoter no longer exists");
  }
  const agentId = optStr(form, "agentId");
  if (agentId && !(await prisma.user.findFirst({ where: { id: agentId, agencyId, role: { in: ["ADMIN", "AGENT"] } }, select: { id: true } }))) {
    throw new FormError("That agent is not part of your agency");
  }
  const lead = await parseClientContact(form, agencyId);

  const timezone = venue?.timezone ?? (str(form, "timezone") || settings.defaultTimezone);
  if (!isValidTimeZone(timezone)) throw new FormError("Unknown time zone");

  const date = required(form, "date", "Date");
  const setStartTime = required(form, "setStartTime", "Start time");
  // Arrive by is optional: left empty, it's 30 minutes before the start (as in the quick booking form).
  const arriveTime = str(form, "arriveTime") || minutesBefore(setStartTime, 30);
  const soundcheckTime = str(form, "soundcheckTime");
  const setEndTime = str(form, "setEndTime");
  const lastDay = readLastDay(date, str(form, "lastDay"));

  const { arriveBy, soundcheckAt, setStart, setEnd } = buildSchedule(
    date,
    { arrive: arriveTime, soundcheck: soundcheckTime, setStart: setStartTime, setEnd: setEndTime },
    timezone,
    lastDay,
  );
  if (setEnd && setEnd.getTime() === setStart.getTime()) throw new FormError("Set end must be after set start");

  const currency = oneOf(str(form, "currency"), CURRENCIES, settings.defaultCurrency as (typeof CURRENCIES)[number]);
  const dealType = oneOf(str(form, "dealType"), DEAL_TYPES, "BUY_SELL");
  const commissionPct = num(form, "commissionPct") ?? artist?.defaultCommission ?? settings.defaultCommission;
  if (commissionPct < 0 || commissionPct > 100) throw new FormError("Commission must be between 0 and 100%");
  const vatPct = num(form, "vatPct") ?? 0;
  if (vatPct < 0 || vatPct > 100) throw new FormError("VAT must be between 0 and 100%");

  let feeMinor: number;
  let artistFeeMinor: number | null;
  let depositMinor: number;
  let bookingFeeMinor: number;
  try {
    feeMinor = toMinor(str(form, "fee"), currency);
    artistFeeMinor = str(form, "artistFee") ? toMinor(str(form, "artistFee"), currency) : null;
    depositMinor = toMinor(str(form, "deposit"), currency);
    bookingFeeMinor = toMinor(str(form, "bookingFee"), currency);
  } catch {
    throw new FormError("Check the money amounts: use numbers only, like 1250.00");
  }
  if (feeMinor < 0 || depositMinor < 0 || bookingFeeMinor < 0 || (artistFeeMinor ?? 0) < 0) throw new FormError("Amounts cannot be negative");
  if (depositMinor > feeMinor + bookingFeeMinor && feeMinor > 0) throw new FormError("Deposit cannot be more than the fee");

  const depositDue = str(form, "depositDueDate");
  const radiusKm = int(form, "radiusKm");
  const radiusDays = int(form, "radiusDays");
  if ((radiusKm === null) !== (radiusDays === null)) {
    throw new FormError("A radius clause needs both a distance and a number of days");
  }

  return {
    artistId,
    venueId: venue?.id ?? null,
    promoterId,
    agentId,
    ...lead,
    eventName: str(form, "eventName"),
    eventType: oneOf(str(form, "eventType"), EVENT_TYPES, "GIG"),
    status,
    dealType,
    timezone,
    arriveBy,
    soundcheckAt,
    setStart,
    setEnd,
    lastDay,
    currency,
    feeMinor,
    artistFeeMinor: dealType === "BUY_SELL" ? artistFeeMinor : null,
    commissionPct,
    vatPct,
    bookingFeeMinor,
    depositMinor,
    depositDueDate: depositDue ? zonedToUtc(depositDue, "23:59", timezone) : null,
    dealNotes: str(form, "dealNotes"),
    radiusKm,
    radiusDays,
    travel: str(form, "travel"),
    accommodation: str(form, "accommodation"),
    dayContact: str(form, "dayContact"),
    hospitality: str(form, "hospitality"),
    notes: str(form, "notes"),
    tags: normaliseTags(str(form, "tags")),
    notifyClientOnArrival: str(form, "notifyClientOnArrival") === "on",
  };
}

export type NewClientContact = { firstName: string; surname: string; email: string; phone: string };

/**
 * "Client's lead contact" on the booking form (src/components/client-lead-picker.tsx): someone already here, nobody
 * (empty: automatic, the venue's or company's lead contact), or someone new, who is only added once the booking saves
 * (see addClientContact), so a "Hold on" before saving never adds them twice. Nothing changes when the form lacks it.
 * `newClientContact` is only there when someone new is asked for, so the rest can go straight into a booking.
 */
async function parseClientContact(form: FormData, agencyId: string): Promise<{ clientContactId?: string | null; newClientContact?: NewClientContact }> {
  if (!form.has("clientContactId")) return {};
  const value = str(form, "clientContactId");
  if (!value) return { clientContactId: null };
  if (value === NEW_CONTACT) {
    const name = str(form, "newContactName").replace(/\s+/g, " ").trim();
    if (!name) throw new FormError("Put in the name of the client's lead contact, or choose someone");
    const email = str(form, "newContactEmail").toLowerCase();
    if (email && !isEmail(email)) throw new FormError("Check the lead contact's email address");
    const [firstName, ...rest] = name.split(" ");
    return { clientContactId: null, newClientContact: { firstName, surname: rest.join(" "), email, phone: str(form, "newContactPhone") } };
  }
  const person = await prisma.person.findFirst({ where: { id: value, agencyId }, select: { id: true } });
  if (!person) throw new FormError("That lead contact has been deleted. Choose someone else.");
  return { clientContactId: person.id };
}

/**
 * Add the "Someone new" lead contact from the booking form, at the booking's venue (or, without one, the paying company
 * unless it's a private customer), and return their id.
 */
export async function addClientContact(user: { id: string; agencyId: string }, p: NewClientContact, at: { venueId: string | null; promoterId: string | null }) {
  const company =
    !at.venueId && at.promoterId
      ? await prisma.contact.findFirst({ where: { id: at.promoterId, agencyId: user.agencyId, type: { not: "CLIENT" } }, select: { id: true } })
      : null;
  const person = await prisma.person.create({ data: { ...p, agencyId: user.agencyId, venueId: at.venueId, companyId: company?.id ?? null } });
  await logActivity(user, "PERSON", person.id, "added person", personName(person));
  return person.id;
}

/** Punctuality for each of the agency's artists over their gigs between `from` and now. */
export async function punctualityByArtist(settings: Settings, from: Date, artistId?: string) {
  const now = new Date();
  const bookings = await prisma.booking.findMany({
    where: { agencyId: settings.agencyId, arriveBy: { gte: from, lte: now }, status: { not: "CANCELLED" }, ...(artistId ? { artistId } : {}) },
    select: {
      artistId: true,
      status: true,
      arriveBy: true,
      setStart: true,
      setEnd: true,
      venue: { select: { latitude: true, longitude: true } },
      checkIns: { select: { kind: true, at: true, source: true, distanceM: true, etaMinutes: true } },
    },
  });
  const byArtist = new Map<string, ArrivalSummary[]>();
  for (const b of bookings) {
    if (!b.artistId) continue;
    const list = byArtist.get(b.artistId) ?? [];
    list.push(arrivalFor(b, settings, now));
    byArtist.set(b.artistId, list);
  }
  return new Map([...byArtist].map(([id, list]) => [id, punctuality(list)]));
}
