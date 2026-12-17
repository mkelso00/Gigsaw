import type { Metadata } from "next";
import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { ContactsTabs } from "@/components/contacts-tabs";
import { makeSelectedPeopleCustomers } from "@/actions/people";
import { SelectAll, SelectedAction, SelectionBar } from "@/components/client-bits";
import { DropMenu } from "@/components/header-actions";
import { Icon } from "@/components/icons";
import { PAGE_SIZE, Pager, pageFrom } from "@/components/pager";
import { Segmented } from "@/components/ui";
import { Empty, PageHeader } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { personName } from "@/lib/person-name";
import { venueColour } from "@/lib/rota";

export const metadata: Metadata = { title: "People" };

const SHOW = [
  ["", "Everyone"],
  ["acts", "In an act"],
  ["venues", "At a venue"],
  ["companies", "At a company"],
  // People in nothing: often customers brought in from another system, waiting to be made private customers.
  ["alone", "On their own"],
] as const;

export default async function PeoplePage({ searchParams }: { searchParams: Promise<{ q?: string; show?: string; page?: string }> }) {
  const user = await requireStaff();
  const { q, show, page: pageParam } = await searchParams;
  const contains = q ? { contains: q, mode: "insensitive" as const } : null;
  const where: Prisma.PersonWhereInput = {
    agencyId: user.agencyId,
    ...(show === "acts"
      ? { acts: { some: {} } }
      : show === "venues"
        ? { venueId: { not: null } }
        : show === "companies"
          ? { companyId: { not: null } }
          : show === "alone"
            ? { acts: { none: {} }, venueId: null, companyId: null, login: null }
            : {}),
    ...(contains
      ? {
          OR: [
            { firstName: contains },
            { surname: contains },
            { alias: contains },
            { email: contains },
            { phone: contains },
            { acts: { some: { act: { name: contains } } } },
            { venue: { name: contains } },
            { company: { name: contains } },
          ],
        }
      : {}),
  };
  // A page at a time: businesses bring in thousands of people from their old system.
  const total = await prisma.person.count({ where });
  const page = pageFrom(pageParam, total);
  const people = await prisma.person.findMany({
    where,
    include: {
      acts: { include: { act: { select: { id: true, name: true, colour: true } } } },
      venue: { select: { id: true, name: true, colour: true } },
      company: { select: { id: true, name: true, company: true } },
    },
    orderBy: [{ firstName: "asc" }, { surname: "asc" }, { id: "asc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });
  const pageHref = (n: number) =>
    `/people?${new URLSearchParams(Object.entries({ q, show, page: n > 1 ? String(n) : "" }).filter((e): e is [string, string] => !!e[1]))}`;

  return (
    <div>
      <PageHeader
        title="People"
        subtitle="Musicians, venue managers and anyone you work with. A person can be in several acts and work at a venue or company."
        actions={
          <>
            <DropMenu label="More">
              <Link href="/artists/import#template-people">Import from a spreadsheet</Link>
            </DropMenu>
            <Link href="/people/new" className="btn btn-primary">
              Add person
            </Link>
          </>
        }
      />
      <ContactsTabs active="people" />
      {/* One quiet line: search (Enter to search) and who to show. */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <form className="relative min-w-0 flex-1 basis-full sm:basis-auto">
          {show && <input type="hidden" name="show" value={show} />}
          <Icon name="search" className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-ink-400" />
          <input
            name="q"
            type="search"
            defaultValue={q}
            placeholder="Search by name, act, venue, company, phone or email"
            aria-label="Search people"
            className="input pl-10"
          />
        </form>
        <Segmented
          label="Show"
          items={SHOW.map(([v, l]) => ({
            href: `/people?${new URLSearchParams(Object.entries({ q, show: v }).filter((e): e is [string, string] => !!e[1]))}`,
            label: l,
            on: (show ?? "") === v,
          }))}
        />
      </div>
      {people.length === 0 ? (
        <Empty>
          {q || show ? "No one matches." : "No people yet."}{" "}
          <Link href="/people/new" className="link">
            Add a person
          </Link>{" "}
          to put musicians into acts, or record who manages each venue.
        </Empty>
      ) : (
        <form>
          <div className="card overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th className="w-10">
                    <SelectAll name="ids" />
                  </th>
                  <th>Name</th>
                  <th>Acts</th>
                  <th>Company</th>
                  <th>Phone</th>
                </tr>
              </thead>
              <tbody>
                {people.map((p) => (
                  <tr key={p.id} className="hover:bg-ink-50">
                    <td>
                      <input type="checkbox" name="ids" value={p.id} aria-label={`Select ${personName(p)}`} className="h-5 w-5 accent-ink-950" />
                    </td>
                    <td>
                      <Link href={`/people/${p.id}`} className="link">
                        {personName(p)}
                      </Link>
                      {p.alias && (
                        <div className="text-xs text-ink-500">
                          {p.firstName} {p.surname}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        {p.acts.map((m) => (
                          <Link key={m.id} href={`/artists/${m.act.id}`} className="badge bg-ink-100 text-ink-800 hover:bg-ink-200">
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.act.colour }} />
                            {m.act.name}
                            {m.jobTitle && <span className="text-ink-500">· {m.jobTitle}</span>}
                          </Link>
                        ))}
                      </div>
                    </td>
                    <td>
                      {p.venue ? (
                        <Link href={`/venues/${p.venue.id}`} className="flex items-center gap-2 hover:underline">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: venueColour(p.venue) }} />
                          {p.venue.name}
                        </Link>
                      ) : p.company ? (
                        <Link href={`/contacts/${p.company.id}`} className="hover:underline">
                          {p.company.company || p.company.name}
                        </Link>
                      ) : (
                        <span className="text-ink-400">–</span>
                      )}
                      {p.jobTitle && <div className="text-xs text-ink-500">{p.jobTitle}</div>}
                    </td>
                    <td className="whitespace-nowrap">
                      {p.phone ? <a href={`tel:${p.phone.replace(/\s/g, "")}`}>{p.phone}</a> : <span className="text-ink-400">–</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <SelectionBar name="ids" noun="person" plural="people">
            <SelectedAction
              name="ids"
              action={makeSelectedPeopleCustomers}
              label="Make private customers"
              confirm="Make the {n} ticked into private customers? They move to Companies & customers."
              things="people"
              className="btn btn-sm btn-primary"
            />
          </SelectionBar>
          <Pager page={page} total={total} href={pageHref} noun="people" />
        </form>
      )}
    </div>
  );
}
