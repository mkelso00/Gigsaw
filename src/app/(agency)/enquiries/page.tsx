import type { Metadata } from "next";
import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { deleteEnquiry, setEnquiryStatus, setLeadAside } from "@/actions/enquiries";
import { CLOSE_REASONS } from "@/lib/lapsed-leads";
import { makeProposal } from "@/actions/proposals";
import { ActionForm, ConfirmButton, SubmitButton, ServerForm } from "@/components/forms";
import { FilterPanel } from "@/components/header-actions";
import { ProposalList, ProposalStatusBadge, proposalRowSelect } from "@/components/proposal-list";
import { Empty, PageHeader } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { getSettings, prisma } from "@/lib/db";
import { channelLabel, ENQUIRY_EVENT_TYPES, enquiryRows, enquiryTypeLabel } from "@/lib/enquiries";
import { effectiveStatus, NEW_ACCEPTED, OPEN_STATUSES, proposalRef } from "@/lib/proposals";
import { formatDateTime, localDateKey } from "@/lib/time";

export const metadata: Metadata = { title: "Leads & proposals" };
export const dynamic = "force-dynamic";

// One simple path: an enquiry comes in → a proposal goes out → the customer accepts (and it's a booked wedding or event).
// Anything that stops on the way (a lead set aside, a proposal declined, expired or withdrawn) is under Not going ahead.
const STEPS = [
  { view: "new", label: "New enquiries", hint: "Call or email them. Then press Turn into a proposal, or Not going ahead and it leaves this list." },
  { view: "out", label: "Proposals out", hint: "Proposals not sent yet are at the top. Sent ones wait here for the customer to sign online." },
  {
    view: "accepted",
    label: "Accepted",
    hint: "Signed by the customer and booked. Open one to check the acts and the deposit: new ones are marked until someone does.",
  },
] as const;
const OTHER = [
  { view: "closed", label: "Not going ahead", hint: "Leads set aside, and proposals declined, expired or withdrawn. Back to new brings a lead back." },
  { view: "all", label: "All leads", hint: "Every lead, newest first. Search to find an old one." },
] as const;
type View = (typeof STEPS)[number]["view"] | (typeof OTHER)[number]["view"];
const VIEWS: View[] = ["new", "out", "accepted", "closed", "all"];

/** Old addresses (the earlier tabs) to the step they're now part of. */
function viewOf(sp: Record<string, string | undefined>): View {
  const v = sp.view ?? "new";
  if ((VIEWS as string[]).includes(v)) return v as View;
  if (v === "contacted") return "new";
  if (v === "done") return "out";
  if (v === "quotes") return sp.status === "ACCEPTED" ? "accepted" : ["DECLINED", "EXPIRED", "WITHDRAWN"].includes(sp.status ?? "") ? "closed" : "out";
  return "new";
}

/** Leads (from the website's enquiry form or added by hand) and the proposals made from them, step by step. */
export default async function EnquiriesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireStaff();
  const sp = await searchParams;
  const view = viewOf(sp);
  const settings = await getSettings(user.agencyId);
  const tz = settings.defaultTimezone;
  const today = localDateKey(new Date(), tz);

  const leadWhere: Prisma.EnquiryWhereInput = { agencyId: user.agencyId };
  if (sp.type && ENQUIRY_EVENT_TYPES.some((t) => t.value === sp.type)) leadWhere.eventType = sp.type;
  if (sp.q) leadWhere.OR = ["name", "email", "phone", "venue", "message", "budget"].map((k) => ({ [k]: { contains: sp.q, mode: "insensitive" } }));

  // Proposals: only each one's latest version. "Out" is a draft, or sent and still in date.
  const live = { OR: [{ validUntil: null }, { validUntil: { gte: today } }] };
  const latest = { agencyId: user.agencyId, supersededById: null };
  const outWhere: Prisma.QuoteWhereInput = { OR: [{ status: "DRAFT" }, { status: { in: OPEN_STATUSES }, ...live }] };
  const closedWhere: Prisma.QuoteWhereInput = {
    OR: [{ status: { in: ["DECLINED", "WITHDRAWN", "EXPIRED"] } }, { status: { in: OPEN_STATUSES }, validUntil: { lt: today } }],
  };
  const proposalSearch: Prisma.QuoteWhereInput = sp.q
    ? { OR: [{ title: { contains: sp.q, mode: "insensitive" } }, { contact: { name: { contains: sp.q, mode: "insensitive" } } }] }
    : {};
  const leadStatuses = view === "new" ? ["NEW", "CONTACTED"] : view === "closed" ? ["CLOSED"] : view === "all" ? null : [];
  const proposalStage = view === "out" ? outWhere : view === "accepted" ? { status: "ACCEPTED" } : view === "closed" ? closedWhere : null;

  const [enquiries, proposals, newCount, outCount, acceptedCount, newAccepted] = await Promise.all([
    leadStatuses && leadStatuses.length === 0
      ? Promise.resolve([])
      : prisma.enquiry.findMany({
          where: { ...leadWhere, ...(leadStatuses ? { status: { in: leadStatuses } } : {}) },
          orderBy: { createdAt: "desc" },
          take: 200,
          include: {
            booking: { select: { id: true, reference: true, status: true } },
            event: { select: { id: true, name: true } },
            contact: { select: { id: true, name: true } },
            // The proposal that counts: the newest version that hasn't been replaced.
            quotes: {
              where: { supersededById: null },
              orderBy: { createdAt: "desc" },
              take: 1,
              select: { id: true, number: true, version: true, status: true, supersededById: true, validUntil: true },
            },
          },
        }),
    proposalStage
      ? prisma.quote.findMany({
          where: { ...latest, AND: [proposalStage, proposalSearch] },
          orderBy: { updatedAt: "desc" },
          take: 200,
          select: proposalRowSelect,
        })
      : Promise.resolve([]),
    prisma.enquiry.count({ where: { agencyId: user.agencyId, status: { in: ["NEW", "CONTACTED"] } } }),
    prisma.quote.count({ where: { ...latest, ...outWhere } }),
    prisma.quote.count({ where: { ...latest, status: "ACCEPTED" } }),
    prisma.quote.count({ where: { agencyId: user.agencyId, ...NEW_ACCEPTED } }),
  ]);
  const stepCount: Record<string, number> = { new: newCount, out: outCount, accepted: acceptedCount };
  const link = (v: View) => `/enquiries?${new URLSearchParams({ ...(v !== "new" ? { view: v } : {}), ...(sp.q ? { q: sp.q } : {}) })}`;
  const hint = [...STEPS, ...OTHER].find((x) => x.view === view)!.hint;

  // Proposals out: not sent yet first (something to do), then waiting for the customer. Accepted: new ones first.
  const stateOf = (q: (typeof proposals)[number]) => effectiveStatus(q, today);
  const drafts = view === "out" ? proposals.filter((q) => stateOf(q) === "DRAFT") : [];
  const waiting = view === "out" ? proposals.filter((q) => stateOf(q) !== "DRAFT") : [];
  const accepted = view === "accepted" ? [...proposals].sort((a, b) => Number(!!a.dealtWithAt) - Number(!!b.dealtWithAt)) : [];

  return (
    <div>
      <PageHeader
        title="Leads & proposals"
        subtitle="An enquiry comes in, a proposal goes out, the customer accepts. Each step has its own list."
        actions={
          <>
            <Link href="/enquiries/new" className="btn btn-primary">
              Add lead
            </Link>
            {user.role === "ADMIN" && (
              <Link href="/settings/enquiries" className="btn">
                Form settings
              </Link>
            )}
          </>
        }
      />

      {/* The three steps, in order, then the two side lists. */}
      <nav aria-label="Steps" className="mb-3 flex flex-wrap items-stretch gap-2" data-testid="lead-steps">
        {STEPS.map((st, i) => {
          const on = view === st.view;
          const n = stepCount[st.view];
          return (
            <span key={st.view} className="flex items-center gap-2">
              {i > 0 && (
                <span aria-hidden className="text-ink-300">
                  →
                </span>
              )}
              <Link
                href={link(st.view)}
                aria-current={on ? "page" : undefined}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm whitespace-nowrap ${
                  on ? "border-ink-950 bg-ink-950 text-white" : "border-ink-200 bg-white text-ink-800 hover:border-ink-400"
                }`}
              >
                <span className={`font-mono text-[11px] ${on ? "text-white/60" : "text-ink-400"}`}>{i + 1}</span>
                {st.label}
                <span
                  className={`rounded-full px-1.5 text-[11px] font-semibold ${
                    st.view === "new" && n ? "bg-amber-400 text-ink-950" : on ? "bg-white/15 text-white" : "bg-ink-100 text-ink-600"
                  }`}
                >
                  {n}
                </span>
                {st.view === "accepted" && newAccepted > 0 && (
                  <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[11px] font-semibold text-ink-950">{newAccepted} new</span>
                )}
              </Link>
            </span>
          );
        })}
        <span className="ml-auto flex items-center gap-1">
          {OTHER.map((o) => (
            <Link
              key={o.view}
              href={link(o.view)}
              aria-current={view === o.view ? "page" : undefined}
              className={`rounded-lg px-3 py-2 text-sm whitespace-nowrap ${view === o.view ? "bg-ink-100 font-medium text-ink-950" : "text-ink-500 hover:text-ink-950"}`}
            >
              {o.label}
            </Link>
          ))}
        </span>
      </nav>
      <p className="mb-4 text-sm text-ink-600" data-testid="step-hint">
        {hint}
      </p>

      <FilterPanel active={[sp.q, sp.type].filter(Boolean).length}>
        <form className="card mb-4 flex flex-wrap items-end gap-3 p-3">
          {view !== "new" && <input type="hidden" name="view" value={view} />}
          <label className="min-w-48 flex-1">
            <span className="label">Search</span>
            <input name="q" defaultValue={sp.q} placeholder="Name, email, venue, message or proposal" className="input" />
          </label>
          {view !== "out" && view !== "accepted" && (
            <label>
              <span className="label">Type of event</span>
              <select name="type" defaultValue={sp.type ?? ""} className="input">
                <option value="">Any type</option>
                {ENQUIRY_EVENT_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="btn">Filter</button>
        </form>
      </FilterPanel>

      {view === "out" &&
        (drafts.length + waiting.length === 0 ? (
          <Empty>{sp.q ? "No proposals match." : "No proposals out. Press Turn into a proposal on a new enquiry to start one."}</Empty>
        ) : (
          <div className="space-y-6">
            {drafts.length > 0 && (
              <section>
                <h2 className="section-title mb-2">Not sent yet</h2>
                <ProposalList proposals={drafts} today={today} />
              </section>
            )}
            {waiting.length > 0 && (
              <section>
                <h2 className="section-title mb-2">Waiting for the customer</h2>
                <ProposalList proposals={waiting} today={today} />
              </section>
            )}
          </div>
        ))}

      {view === "accepted" &&
        (accepted.length === 0 ? (
          <Empty>{sp.q ? "No proposals match." : "No accepted proposals yet."}</Empty>
        ) : (
          <ProposalList proposals={accepted} today={today} />
        ))}

      {view === "closed" && proposals.length > 0 && (
        <section className="mb-6">
          <h2 className="section-title mb-2">Proposals declined, expired or withdrawn</h2>
          <ProposalList proposals={proposals} today={today} />
        </section>
      )}

      {(view === "new" || view === "closed" || view === "all") &&
        (enquiries.length === 0 ? (
          view === "closed" && proposals.length > 0 ? null : (
            <Empty>
              {sp.q || sp.type ? (
                "No leads match."
              ) : view === "new" ? (
                <>
                  No new enquiries.{" "}
                  {settings.enquiryOn ? (
                    "New ones from your website will show up here."
                  ) : (
                    <>
                      Put the enquiry form on your website from{" "}
                      <Link href="/settings/enquiries" className="link">
                        Settings
                      </Link>{" "}
                      to get them here.
                    </>
                  )}
                </>
              ) : (
                "Nothing here yet."
              )}
            </Empty>
          )
        ) : (
          <section>
            {view === "closed" && <h2 className="section-title mb-2">Leads set aside</h2>}
            <ul className="space-y-3">
              {enquiries.map((e) => {
                const proposal = e.quotes[0];
                const details = enquiryRows({ ...e, acts: Array.isArray(e.acts) ? (e.acts as { id: string; name: string }[]) : [] }).filter(
                  ([k]) => !["Name", "Email", "Phone", "Type of event", "Message"].includes(k),
                );
                return (
                  <li key={e.id} id={e.id} className={`card scroll-mt-6 p-4 sm:p-5 ${e.status === "NEW" ? "ring-2 ring-amber-300" : ""}`}>
                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-base font-semibold text-ink-950">{e.name}</h2>
                          {e.status === "NEW" ? (
                            <span className="badge bg-amber-100 text-amber-900">New</span>
                          ) : e.status === "CONTACTED" ? (
                            <span className="badge bg-sky-50 text-sky-800">Contacted</span>
                          ) : e.status === "CLOSED" ? (
                            <span className="badge bg-ink-100 text-ink-500">Not going ahead</span>
                          ) : (
                            <span className="badge bg-ink-100 text-ink-600">Proposal made</span>
                          )}
                          {e.eventType && <span className="badge bg-ink-100 text-ink-700">{enquiryTypeLabel(e.eventType)}</span>}
                          {e.channel !== "WEBSITE" && <span className="badge bg-ink-100 text-ink-700">{channelLabel(e.channel)}</span>}
                          {proposal && (
                            <Link href={`/quotes/${proposal.id}`} className="inline-flex items-center gap-1.5 hover:underline" title="This lead's proposal">
                              <span className="font-mono text-[11px] text-ink-500">{proposalRef(proposal)}</span>
                              <ProposalStatusBadge q={proposal} today={today} />
                            </Link>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                          <a href={`mailto:${e.email}`} className="link break-all">
                            {e.email}
                          </a>
                          {e.phone && (
                            <a href={`tel:${e.phone.replace(/\s/g, "")}`} className="link">
                              {e.phone}
                            </a>
                          )}
                        </div>
                      </div>
                      <div className="text-xs text-ink-500">
                        {formatDateTime(e.createdAt, tz)}
                        {e.source && <div className="max-w-[16rem] truncate">from {e.source}</div>}
                      </div>
                    </div>

                    {details.length > 0 && (
                      <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
                        {details.map(([k, v]) => (
                          <div key={k} className={k === "Acts they like" ? "sm:col-span-3" : ""}>
                            <dt className="text-xs text-ink-500">{k}</dt>
                            <dd className="mt-0.5 text-ink-950">{v}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {e.message && <p className="mt-4 rounded-lg bg-ink-50 p-3 text-sm whitespace-pre-line text-ink-800">{e.message}</p>}
                    {e.status === "CLOSED" && e.closedReason && (
                      <p className="mt-3 text-sm text-ink-600">
                        <span className="font-medium">Not going ahead:</span> {e.closedReason}
                      </p>
                    )}
                    {e.contactedAt && e.status !== "NEW" && <p className="mt-2 text-xs text-ink-500">Contacted {formatDateTime(e.contactedAt, tz)}</p>}

                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink-100 pt-4">
                      {proposal ? (
                        <Link href={`/quotes/${proposal.id}`} className="btn btn-sm">
                          Proposal {proposalRef(proposal)}
                        </Link>
                      ) : (
                        e.contact && (
                          <ActionForm action={makeProposal.bind(null, "enquiry", e.id)}>
                            <SubmitButton className="btn btn-sm btn-volt" pendingText="Starting…">
                              Turn into a proposal
                            </SubmitButton>
                          </ActionForm>
                        )
                      )}
                      {e.booking && (
                        <Link href={`/bookings/${e.booking.id}`} className="btn btn-sm">
                          Booking {e.booking.reference}
                        </Link>
                      )}
                      {e.event && (
                        <Link href={`/events/${e.event.id}`} className="btn btn-sm">
                          {e.eventType === "WEDDING" ? "Wedding" : "Event"}
                        </Link>
                      )}
                      {e.contact && (
                        <Link href={`/contacts/${e.contact.id}`} className="btn btn-sm">
                          Customer
                        </Link>
                      )}
                      {!e.booking && !e.event && <span className="text-xs text-ink-500">No date given, so no booking was made.</span>}
                      <span className="ml-auto flex flex-wrap gap-2">
                        {e.status === "NEW" && (
                          <ServerForm action={setEnquiryStatus.bind(null, e.id, "CONTACTED")}>
                            <button className="btn btn-sm btn-primary">Customer contacted</button>
                          </ServerForm>
                        )}
                        {(e.status === "NEW" || e.status === "CONTACTED") && (
                          <details className="relative">
                            <summary className="btn btn-sm list-none">Not going ahead</summary>
                            <ActionForm
                              action={setLeadAside.bind(null, e.id)}
                              className="absolute right-0 z-20 mt-1 w-72 space-y-3 rounded-xl border border-ink-200 bg-white p-3 shadow-lg"
                            >
                              <label className="block">
                                <span className="label">Why?</span>
                                <select name="reason" required defaultValue="" className="input">
                                  <option value="" disabled>
                                    Choose…
                                  </option>
                                  {CLOSE_REASONS.map((r) => (
                                    <option key={r}>{r}</option>
                                  ))}
                                </select>
                              </label>
                              <label className="block">
                                <span className="label">A note (optional)</span>
                                <input name="note" maxLength={300} className="input" />
                              </label>
                              <p className="text-xs text-ink-500">
                                It moves to Not going ahead, and any date it holds is freed. A proposal still being drafted or sent is withdrawn.
                              </p>
                              <SubmitButton className="btn btn-sm btn-primary w-full" pendingText="Saving…">
                                Set it aside
                              </SubmitButton>
                            </ActionForm>
                          </details>
                        )}
                        {e.status !== "NEW" && (
                          <ServerForm action={setEnquiryStatus.bind(null, e.id, "NEW")}>
                            <button className="btn btn-sm">Back to new</button>
                          </ServerForm>
                        )}
                        <ServerForm action={deleteEnquiry.bind(null, e.id)}>
                          <ConfirmButton
                            className="btn btn-sm btn-danger"
                            message="Delete this lead as spam? Its Enquiry booking or wedding goes too (if nothing's been added to it), and the customer if they were new."
                          >
                            Spam
                          </ConfirmButton>
                        </ServerForm>
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
    </div>
  );
}
