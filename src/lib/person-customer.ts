import "server-only";
import { prisma } from "@/lib/db";

/**
 * Turn people into private customers (a Contact of type CLIENT), so they can be chosen as the customer on a wedding,
 * event or booking. For people brought in from another system (e.g. Overture) as plain people, not tagged Customer.
 *
 * Each one's name, email, phone and address go on the customer, and their notes become a note. A private customer
 * already on file with the same email (or, with no email, the same name) is used rather than making a second. The person then goes from People, unless
 * they're also something there (in an act, at a venue or company, with a login, a lead contact, or on a line-up or pay
 * share): then they stay as a person too.
 *
 * Returns each person's customer, in the order given, and how many people were kept as well.
 */
export async function makePeopleCustomers(agencyId: string, personIds: string[], authorId: string | null) {
  const people = await prisma.person.findMany({
    where: { id: { in: personIds }, agencyId },
    include: {
      _count: {
        select: {
          acts: true,
          standIns: true,
          leadOf: true,
          leadForBookings: true,
          leadForVenues: true,
          leadForCompanies: true,
          actPayShares: true,
          gigPayShares: true,
        },
      },
      login: { select: { id: true } },
    },
  });
  const byId = new Map(people.map((p) => [p.id, p]));
  const done: { personId: string; contactId: string; name: string; kept: boolean; reused: boolean }[] = [];
  for (const id of personIds) {
    const p = byId.get(id);
    if (!p) continue;
    const name = `${p.firstName} ${p.surname}`.trim() || p.alias.trim();
    const email = p.email.trim();
    // The same customer already on file: by email, or with no email by name, so pressing twice never makes two.
    const existing = await prisma.contact.findFirst({
      where: { agencyId, type: "CLIENT", ...(email ? { email: { equals: email, mode: "insensitive" } } : { name: { equals: name, mode: "insensitive" } }) },
      orderBy: { createdAt: "asc" },
    });
    const contact =
      existing ??
      (await prisma.contact.create({
        data: { agencyId, type: "CLIENT", name, email, phone: p.phone.trim(), address: p.address.trim(), importRef: p.importRef },
      }));
    if (existing) {
      // Fill in what the customer is missing, never overwrite what's there.
      const fill = {
        ...(!existing.phone && p.phone.trim() ? { phone: p.phone.trim() } : {}),
        ...(!existing.address && p.address.trim() ? { address: p.address.trim() } : {}),
      };
      if (Object.keys(fill).length) await prisma.contact.update({ where: { id: existing.id }, data: fill });
    }
    if (p.notes.trim()) await prisma.contactNote.create({ data: { contactId: contact.id, authorId, body: p.notes.trim() } });
    const c = p._count;
    const kept =
      !!p.login ||
      !!p.venueId ||
      !!p.companyId ||
      c.acts + c.standIns + c.leadOf + c.leadForBookings + c.leadForVenues + c.leadForCompanies + c.actPayShares + c.gigPayShares > 0;
    if (!kept) await prisma.person.delete({ where: { id: p.id } });
    done.push({ personId: p.id, contactId: contact.id, name, kept, reused: !!existing });
  }
  return done;
}
