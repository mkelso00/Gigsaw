import type { Metadata } from "next";
import Link from "next/link";
import { DropMenu } from "@/components/header-actions";
import { Icon } from "@/components/icons";
import { ArtistDot, Empty, PageHeader } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { punctualityByArtist } from "@/lib/bookings";
import { getSettings, prisma } from "@/lib/db";
import { SIGNUP_BADGE, signupLabel, signupStatus } from "@/lib/act-signup";
import { needsLead } from "@/lib/payee";
import { loadPayActs, payeeFor } from "@/lib/payee-server";

export const metadata: Metadata = { title: "Acts" };

const VIEWS = [
  ["list", "List"],
  ["cards", "Cards"],
  ["bands", "Bands"],
] as const;
type View = (typeof VIEWS)[number][0];

export default async function ArtistsPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string; show?: string; removed?: string }> }) {
  const user = await requireStaff();
  const sp = await searchParams;
  const view: View = VIEWS.some(([v]) => v === sp.view) ? (sp.view as View) : "list";
  const settings = await getSettings(user.agencyId);
  const now = new Date();
  const contains = sp.q ? { contains: sp.q, mode: "insensitive" as const } : null;
  // Removed acts (src/lib/act-remove.ts) are kept out of the list, with their own view to bring one back.
  const removedView = sp.removed === "1";
  const [all, stats, newActs, removedCount] = await Promise.all([
    prisma.artist.findMany({
      where: {
        agencyId: user.agencyId,
        archivedAt: removedView ? { not: null } : null,
        ...(contains
          ? {
              OR: [
                { name: contains },
                { genre: contains },
                { email: contains },
                { phone: contains },
                { members: { some: { person: { OR: [{ firstName: contains }, { surname: contains }] } } } },
              ],
            }
          : {}),
      },
      orderBy: { name: "asc" },
      include: {
        agent: { select: { name: true } },
        login: { select: { id: true, passwordHash: true } },
        members: { select: { person: { select: { login: { select: { passwordHash: true } } } } } },
        partActs: { include: { child: { select: { id: true, name: true, colour: true } } } },
        partOf: { include: { parent: { select: { id: true, name: true } } } },
        _count: { select: { members: true, bookings: { where: { archivedAt: null, setStart: { gte: now }, status: { not: "CANCELLED" } } } } },
      },
    }),
    punctualityByArtist(settings, new Date(now.getTime() - 365 * 86_400_000)),
    prisma.actApplication.count({ where: { agencyId: user.agencyId, status: "NEW" } }),
    prisma.artist.count({ where: { agencyId: user.agencyId, archivedAt: { not: null } } }),
  ]);
  // "Details missing": no bank details or address yet from whoever the act's invoices go to (src/lib/payee.ts).
  // "No lead chosen": a band of two or more people with nobody chosen to get its invoices.
  const pay = await loadPayActs(
    user.agencyId,
    all.map((a) => a.id),
  );
  const payees = new Map([...pay].map(([id, act]) => [id, payeeFor(act)]));
  const missing = (a: { id: string }) => {
    const p = payees.get(a.id);
    return !!p && !p.detailsCompletedAt;
  };
  const noLead = (a: { id: string }) => {
    const act = pay.get(a.id);
    return !!act && needsLead(act);
  };
  const missingCount = all.filter(missing).length;
  const noLeadCount = all.filter(noLead).length;
  // Who has signed up to the act app (src/lib/act-signup.ts), for chasing everyone onto Gigsaw.
  const signedUp = (a: (typeof all)[number]) => signupStatus(a) === "SIGNED_UP";
  const signedUpCount = all.filter(signedUp).length;
  const acts =
    sp.show === "bands"
      ? all.filter((a) => a.partActs.length)
      : sp.show === "solo"
        ? all.filter((a) => !a.partActs.length)
        : sp.show === "details"
          ? all.filter(missing)
          : sp.show === "lead"
            ? all.filter(noLead)
            : sp.show === "signedup"
              ? all.filter(signedUp)
              : sp.show === "notsigned"
                ? all.filter((a) => !signedUp(a))
                : all;
  // With "Approved to book" beside it for an act an admin let be booked before signing up (src/lib/book-signed-up.ts).
  const signupBadge = (a: (typeof all)[number]) => {
    const s = signupStatus(a);
    return (
      <>
        <span className={`badge ${SIGNUP_BADGE[s]}`}>{signupLabel(a)}</span>
        {a.bookBeforeSignupAt && s !== "SIGNED_UP" && <span className="badge bg-violet-50 text-violet-800">Approved to book</span>}
      </>
    );
  };
  const missingBadge = <span className="badge bg-amber-50 text-amber-800">Details missing</span>;
  const noLeadBadge = <span className="badge bg-amber-50 text-amber-800">No lead chosen</span>;
  const qs = (extra: Record<string, string | undefined>) =>
    "?" + new URLSearchParams(Object.entries({ view, q: sp.q, show: sp.show, ...extra }).filter((e): e is [string, string] => !!e[1])).toString();

  const onTime = (id: string) => {
    const s = stats.get(id);
    if (s?.onTimeRate == null) return null;
    return (
      <span
        className={`badge ${s.onTimeRate >= 0.9 ? "bg-emerald-100 text-emerald-800" : s.onTimeRate >= 0.7 ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-800"}`}
      >
        {Math.round(s.onTimeRate * 100)}% on time
      </span>
    );
  };
  const initials = (a: { name: string; colour: string }, size = "h-10 w-10 text-sm") => (
    <span className={`flex shrink-0 items-center justify-center rounded-full font-bold text-white ${size}`} style={{ backgroundColor: a.colour }}>
      {a.name.slice(0, 2).toUpperCase()}
    </span>
  );

  return (
    <div>
      <PageHeader
        title="Acts"
        subtitle={
          removedView
            ? "Removed acts: not offered when booking. Their past bookings keep their names. Open one to bring it back."
            : "Your roster: solo singers, duos and bands. A band can be made up of other acts."
        }
        actions={
          <>
            {newActs > 0 && (
              <Link href="/artists/applications" className="btn">
                <span className="h-1.5 w-1.5 rounded-full bg-cue-500 shadow-[0_0_6px_var(--color-cue-400)]" />
                {newActs} new {newActs === 1 ? "act" : "acts"} to approve
              </Link>
            )}
            <DropMenu label="More">
              <Link href="/availability/new">Ask who&apos;s free</Link>
              <Link href="/artists/import">Import from a spreadsheet</Link>
              <Link href="/artists/applications">New act sign-ups</Link>
              {removedCount > 0 && (
                <Link href={removedView ? "/artists" : "/artists?removed=1"}>{removedView ? "Back to current acts" : `Removed acts (${removedCount})`}</Link>
              )}
            </DropMenu>
            <Link href="/artists/new" className="btn btn-primary">
              Add act
            </Link>
          </>
        }
      />
      {/* One quiet line: search on the left (Enter to search), the view on the right. */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <form className="relative min-w-0 flex-1 basis-full sm:basis-auto">
          <input type="hidden" name="view" value={view} />
          <Icon name="search" className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-ink-400" />
          <input
            name="q"
            type="search"
            defaultValue={sp.q}
            placeholder="Search by name, genre, phone or member"
            aria-label="Search acts"
            className="input pl-10"
          />
        </form>
        {all.length > 0 &&
          (
            [
              ["signedup", `Signed up · ${signedUpCount}`, "bg-emerald-50 text-emerald-800 hover:bg-emerald-100"],
              ["notsigned", `Not signed up · ${all.length - signedUpCount}`, "bg-ink-100 text-ink-700 hover:bg-ink-200"],
            ] as const
          ).map(([show, label, tone]) => (
            <Link
              key={show}
              href={`/artists${qs({ show: sp.show === show ? "" : show })}`}
              aria-current={sp.show === show ? "page" : undefined}
              className={`badge shrink-0 py-1.5 text-sm ${sp.show === show ? "bg-ink-950 text-white" : tone}`}
            >
              {label}
            </Link>
          ))}
        {(missingCount > 0 || sp.show === "details") && (
          <Link
            href={`/artists${qs({ show: sp.show === "details" ? "" : "details" })}`}
            aria-current={sp.show === "details" ? "page" : undefined}
            className={`badge shrink-0 py-1.5 text-sm ${sp.show === "details" ? "bg-ink-950 text-white" : "bg-amber-50 text-amber-800 hover:bg-amber-100"}`}
          >
            Details missing · {missingCount}
          </Link>
        )}
        {(noLeadCount > 0 || sp.show === "lead") && (
          <Link
            href={`/artists${qs({ show: sp.show === "lead" ? "" : "lead" })}`}
            aria-current={sp.show === "lead" ? "page" : undefined}
            className={`badge shrink-0 py-1.5 text-sm ${sp.show === "lead" ? "bg-ink-950 text-white" : "bg-amber-50 text-amber-800 hover:bg-amber-100"}`}
          >
            No lead chosen · {noLeadCount}
          </Link>
        )}
        <div className="inline-flex shrink-0 gap-0.5 rounded-lg border border-ink-200 bg-white p-0.5 text-sm" role="tablist" aria-label="View">
          {VIEWS.map(([v, label]) => (
            <Link
              key={v}
              href={`/artists${qs({ view: v })}`}
              aria-current={view === v ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 font-medium transition-colors ${view === v ? "bg-ink-950 text-white" : "text-ink-500 hover:text-ink-950"}`}
            >
              {label}
            </Link>
          ))}
        </div>
      </div>

      {acts.length === 0 ? (
        <Empty>
          {sp.show === "details" && !sp.q
            ? "Every act's details are in."
            : sp.show === "lead" && !sp.q
              ? "Every band has someone for its invoices."
              : sp.show === "notsigned" && !sp.q
                ? "Every act has signed up."
                : sp.q || sp.show
                  ? "No acts match."
                  : "No acts yet."}
        </Empty>
      ) : view === "cards" ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {acts.map((a) => (
            <Link key={a.id} href={`/artists/${a.id}`} className="card card-pad block transition hover:shadow-md">
              <div className="flex items-center gap-3">
                {initials(a)}
                <div className="min-w-0">
                  <div className="truncate font-semibold">{a.name}</div>
                  <div className="truncate text-sm text-ink-500">{[a.genre, a.agent?.name].filter(Boolean).join(" · ") || "No details yet"}</div>
                </div>
              </div>
              {a.partActs.length > 0 && <div className="mt-3 truncate text-sm text-ink-600">Members: {a.partActs.map((l) => l.child.name).join(", ")}</div>}
              <div className="mt-4 flex flex-wrap gap-2 text-xs">
                <span className="badge bg-ink-100 text-ink-700">{a._count.bookings} upcoming</span>
                {onTime(a.id)}
                {signupBadge(a)}
                {missing(a) && missingBadge}
                {noLead(a) && noLeadBadge}
              </div>
            </Link>
          ))}
        </div>
      ) : view === "bands" ? (
        <div className="space-y-4">
          {acts
            .filter((a) => a.partActs.length)
            .map((a) => (
              <section key={a.id} className="card card-pad">
                <Link href={`/artists/${a.id}`} className="flex items-center gap-3 hover:underline">
                  {initials(a, "h-9 w-9 text-xs")}
                  <span className="text-[17px] font-semibold">{a.name}</span>
                  <span className="text-sm font-normal text-ink-500">· {a._count.bookings} upcoming</span>
                </Link>
                <div className="mt-3 flex flex-wrap gap-2 pl-12">
                  {a.partActs.map((l) => (
                    <Link key={l.id} href={`/artists/${l.child.id}`} className="badge bg-ink-100 py-1.5 text-sm text-ink-800 hover:bg-ink-200">
                      <ArtistDot colour={l.child.colour} />
                      {l.child.name}
                      {l.role && <span className="text-ink-500">· {l.role}</span>}
                    </Link>
                  ))}
                </div>
              </section>
            ))}
          {!acts.some((a) => a.partActs.length) && (
            <Empty>No bands made of acts yet. Open a band and add its members from your acts (e.g. Wonderlust = Graham McKee Solo + Jo Drummond Solo).</Empty>
          )}
          {acts.some((a) => !a.partActs.length && !a.partOf.length) && (
            <section className="card card-pad">
              <h2 className="section-title mb-3">Not in a band</h2>
              <div className="flex flex-wrap gap-2">
                {acts
                  .filter((a) => !a.partActs.length && !a.partOf.length)
                  .map((a) => (
                    <Link key={a.id} href={`/artists/${a.id}`} className="badge bg-ink-100 py-1.5 text-sm text-ink-800 hover:bg-ink-200">
                      <ArtistDot colour={a.colour} />
                      {a.name}
                    </Link>
                  ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Act</th>
                <th className="hidden sm:table-cell">Members</th>
                <th>Phone</th>
                <th className="text-right">Upcoming</th>
                <th>On time</th>
              </tr>
            </thead>
            <tbody>
              {acts.map((a) => (
                <tr key={a.id} className="hover:bg-ink-50">
                  <td>
                    <Link href={`/artists/${a.id}`} className="flex items-center gap-2.5 font-medium hover:underline">
                      {initials(a, "h-8 w-8 text-[11px]")}
                      <span>
                        {a.name}
                        {a.genre && <span className="block text-xs font-normal text-ink-500">{a.genre}</span>}
                      </span>
                    </Link>
                    <div className="mt-1 flex flex-wrap gap-1 pl-[42px]">
                      {signupBadge(a)}
                      {missing(a) && missingBadge}
                      {noLead(a) && noLeadBadge}
                    </div>
                  </td>
                  <td className="hidden max-w-72 text-sm sm:table-cell">
                    {a.partActs.length > 0 && <div className="truncate">{a.partActs.map((l) => l.child.name).join(", ")}</div>}
                    {a.partOf.length > 0 && <div className="truncate text-xs text-ink-500">Part of {a.partOf.map((l) => l.parent.name).join(", ")}</div>}
                    {!a.partActs.length &&
                      !a.partOf.length &&
                      (a._count.members ? (
                        <span className="text-ink-500">
                          {a._count.members} {a._count.members === 1 ? "person" : "people"}
                        </span>
                      ) : (
                        <span className="text-ink-400">–</span>
                      ))}
                  </td>
                  <td className="whitespace-nowrap">
                    {a.phone ? <a href={`tel:${a.phone.replace(/\s/g, "")}`}>{a.phone}</a> : <span className="text-ink-400">–</span>}
                  </td>
                  <td className="text-right tabular-nums">{a._count.bookings}</td>
                  <td>{onTime(a.id) ?? <span className="text-ink-400">–</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
