import "server-only";
import { prisma } from "./db";
import { actName } from "./constants";
import { personName } from "./person-name";
import { venueColour } from "./rota";
import { formatDate, localTime } from "./time";

// Search across everything an agency has: acts, venues, contacts and bookings (any date),
// plus the pages of the app. Used by the live search box at the top of every page.

export type SearchHit = {
  kind: "act" | "person" | "venue" | "contact" | "booking" | "event" | "page";
  href: string;
  title: string;
  sub: string;
  colour?: string;
};

const PAGES: [string, string, string][] = [
  ["Dashboard", "/dashboard", "home overview"],
  ["Calendar", "/calendar", "diary month week day"],
  ["Bookings", "/bookings", "bookings list"],
  ["New booking", "/bookings/new", "add create booking"],
  ["Weddings & events", "/events", "wedding party corporate customer planner"],
  ["New wedding or event", "/events/new", "add create wedding party"],
  ["Acts", "/artists", "artists singers bands roster"],
  ["People", "/people", "musicians members managers staff"],
  ["Add a person", "/people/new", "new musician member manager"],
  ["Add an act", "/artists/new", "new artist singer band"],
  ["Contacts", "/contacts", "promoters customers clients"],
  ["Add a private customer", "/contacts/new?type=CLIENT", "wedding client new contact"],
  ["Venues", "/venues", "pubs bars places"],
  ["Add a venue", "/venues/new", "new venue"],
  ["Reports", "/reports", "money earnings commission"],
  ["Payments", "/payments", "paid owed collect settle"],
  ["Monthly billing", "/billing", "invoice invoices po purchase order xero month bill"],
  ["Import from Overture", "/artists/import", "csv contacts upload"],
  ["New acts", "/artists/applications", "join link applications onboarding"],
  ["Settings", "/settings/general", "business details time zone currency"],
  ["Internal users", "/settings/users", "team staff agents admins login"],
  ["Notifications", "/settings/notifications", "emails texts messages wording templates sender"],
  ["Booking fee", "/settings/booking-fee", "fee charge"],
  ["Act reminders", "/settings/reminders", "weekly day reminder"],
  ["Arrivals and alerts", "/settings/arrivals", "late overdue grace"],
  ["Email design", "/settings/email-design", "logo colours brand emails branding"],
  ["Plan", "/settings/plan", "billing bill price"],
  ["Demo data", "/settings/demo", "sample"],
  ["Profile", "/profile", "account password my details notifications dark light"],
];

export async function globalSearch(agencyId: string, raw: string, opts: { isOwner: boolean }): Promise<SearchHit[]> {
  const q = raw.trim().slice(0, 100);
  if (!q) return [];
  const contains = { contains: q, mode: "insensitive" as const };
  const now = new Date();
  const bookingWhere = {
    agencyId,
    OR: [
      { reference: contains },
      { eventName: contains },
      { artist: { name: contains } },
      { venue: { name: contains } },
      { venue: { city: contains } },
      { promoter: { name: contains } },
      { promoter: { company: contains } },
    ],
  };
  const bookingInclude = { artist: { select: { name: true } }, venue: { select: { id: true, name: true, city: true, colour: true } } } as const;
  const [events, people, acts, venues, contacts, upcoming, past] = await Promise.all([
    prisma.event.findMany({
      where: { agencyId, OR: [{ name: contains }, { customer: { name: contains } }, { venueText: contains }, { venue: { name: contains } }] },
      take: 4,
      orderBy: { date: "desc" },
      select: { id: true, name: true, date: true, type: true },
    }),
    prisma.person.findMany({
      where: { agencyId, OR: [{ firstName: contains }, { surname: contains }, { alias: contains }, { email: contains }, { phone: contains }] },
      take: 4,
      orderBy: { firstName: "asc" },
      include: {
        acts: { include: { act: { select: { name: true } } }, take: 2 },
        venue: { select: { name: true } },
        company: { select: { name: true, company: true } },
      },
    }),
    prisma.artist.findMany({
      where: { agencyId, archivedAt: null, OR: [{ name: contains }, { email: contains }, { phone: contains }, { genre: contains }] },
      take: 4,
      orderBy: { name: "asc" },
      select: { id: true, name: true, genre: true, phone: true, colour: true },
    }),
    prisma.venue.findMany({
      where: { agencyId, OR: [{ name: contains }, { city: contains }, { address: contains }] },
      take: 5,
      orderBy: { name: "asc" },
      select: { id: true, name: true, city: true, colour: true },
    }),
    prisma.contact.findMany({
      where: { agencyId, OR: [{ name: contains }, { company: contains }, { email: contains }, { phone: contains }] },
      take: 5,
      orderBy: { name: "asc" },
      select: { id: true, name: true, company: true, email: true },
    }),
    prisma.booking.findMany({ where: { ...bookingWhere, setStart: { gte: now } }, include: bookingInclude, orderBy: { setStart: "asc" }, take: 5 }),
    prisma.booking.findMany({ where: { ...bookingWhere, setStart: { lt: now } }, include: bookingInclude, orderBy: { setStart: "desc" }, take: 3 }),
  ]);

  const lower = q.toLowerCase();
  const pages = [...PAGES, ...(opts.isOwner ? ([["Owner area", "/owner", "agencies billing outbox"]] as [string, string, string][]) : [])]
    .filter(([title, href, words]) => `${title} ${words} ${href}`.toLowerCase().includes(lower))
    .slice(0, 3);

  // People and places first, then gigs (soonest first), then pages.
  return [
    ...acts.map<SearchHit>((a) => ({
      kind: "act",
      href: `/artists/${a.id}`,
      title: a.name,
      sub: [a.genre, a.phone].filter(Boolean).join(" · ") || "Act",
      colour: a.colour,
    })),
    ...events.map<SearchHit>((e) => ({
      kind: "event",
      href: `/events/${e.id}`,
      title: e.name,
      sub: new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${e.date}T12:00:00Z`)),
    })),
    ...people.map<SearchHit>((p) => ({
      kind: "person",
      href: `/people/${p.id}`,
      title: personName(p),
      sub:
        [p.acts.map((a) => a.act.name).join(", "), [p.jobTitle, p.venue?.name ?? p.company?.company ?? p.company?.name].filter(Boolean).join(" at "), p.phone]
          .filter(Boolean)
          .join(" · ") || "Person",
    })),
    ...venues.map<SearchHit>((v) => ({ kind: "venue", href: `/venues/${v.id}`, title: v.name, sub: v.city || "Venue", colour: venueColour(v) })),
    ...contacts.map<SearchHit>((c) => ({ kind: "contact", href: `/contacts/${c.id}`, title: c.name, sub: c.company || c.email || "Contact" })),
    ...[...upcoming, ...past].map<SearchHit>((b) => ({
      kind: "booking",
      href: `/bookings/${b.id}`,
      title: `${actName(b)} · ${b.venue?.name ?? "No venue"}`,
      sub: `${formatDate(b.arriveBy, b.timezone)}, ${localTime(b.setStart, b.timezone)} · ${b.reference}${b.status === "CANCELLED" ? " · cancelled" : ""}`,
      colour: b.venue ? venueColour(b.venue) : undefined,
    })),
    ...pages.map<SearchHit>(([title, href]) => ({ kind: "page", href, title, sub: "Go to page" })),
  ];
}
