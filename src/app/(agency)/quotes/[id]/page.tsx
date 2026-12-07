import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteDraftProposal, getProposalLink, markProposalDealtWith, newVersion, sendProposalNow, withdrawProposal } from "@/actions/proposals";
import { CopyField } from "@/components/client-bits";
import { ActionForm, ConfirmButton, SubmitButton, ServerForm } from "@/components/forms";
import { ProposalStatusBadge } from "@/components/proposal-list";
import { PageHeader, Stat } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { formatDay } from "@/lib/enquiries";
import { FREED_ACTION } from "@/lib/lapsed-leads";
import { formatMoney } from "@/lib/money";
import { linePlace, proposalActsNotSignedUp, proposalInclude, proposalUrl, readyToSend } from "@/lib/proposal-server";
import { bookAnywayTitle, bookingRefusal } from "@/lib/book-signed-up";
import { BALANCE_OPTION_STAFF, balancePlan, chosenOption, payChoices, proposalDeposit } from "@/lib/proposal-pay";
import { canEdit, canNewVersion, canResend, canSend, canWithdraw, effectiveStatus, lineTimes, proposalRef, proposalTotals } from "@/lib/proposals";
import { formatDateTime, localDateKey } from "@/lib/time";

export const metadata: Metadata = { title: "Proposal" };
export const dynamic = "force-dynamic";

/** One proposal, for staff: what's on it (with the acts' fees and what we make), sending it, and its history. */
export default async function ProposalPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  const { id } = await params;
  const q = await prisma.quote.findFirst({
    where: { id, agencyId: user.agencyId },
    include: { ...proposalInclude, event: { select: { id: true, name: true } }, enquiry: { select: { id: true, name: true } }, supersededBy: true },
  });
  if (!q) notFound();
  const [versions, activity] = await Promise.all([
    prisma.quote.findMany({
      where: { agencyId: user.agencyId, number: q.number },
      orderBy: { version: "desc" },
      select: { id: true, version: true, status: true, supersededById: true, validUntil: true, sentAt: true },
    }),
    prisma.activity.findMany({
      where: { agencyId: user.agencyId, entity: "QUOTE", entityId: q.id },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { user: { select: { name: true } } },
    }),
  ]);
  const today = localDateKey(new Date(), q.timezone);
  const status = effectiveStatus(q, today);
  const t = proposalTotals(q.lines, q.bookingFeeMinor);
  // The contract type its terms were filled in from, if it still exists.
  const contractType = q.agency.contractTemplates.find((c) => c.id === q.contractTemplateId) ?? null;
  const m = (x: number) => formatMoney(x, q.currency);
  const when = (d: Date) => formatDateTime(d, q.timezone);
  const notReady = canSend(q) ? readyToSend(q, today) : null;
  // Acts on it who haven't signed up to Gigsaw yet (src/lib/book-signed-up.ts): staff can't send it, an admin is asked.
  const notSigned = await proposalActsNotSignedUp(q);
  const notSignedNote = !notSigned.length
    ? null
    : user.role === "ADMIN"
      ? `${bookAnywayTitle(notSigned.map((b) => b.name))}. Approve them on their page first, or send it anyway: you'll be asked to check.`
      : notSigned.map((b) => bookingRefusal(b.name)).join(" ");
  // A wedding: the deposit is the share plus VAT, and the couple choose how to pay the balance (src/lib/proposal-pay.ts).
  const choices = payChoices(q);
  const chosen = status === "ACCEPTED" ? chosenOption(q) : null;
  const latest = versions[0];
  // The lead's Enquiry booking or wedding, cancelled when this lapsed (src/lib/lapsed-leads.ts).
  const freed = status === "DECLINED" || status === "EXPIRED" ? activity.find((a) => a.action === FREED_ACTION) : undefined;
  // What the customer has paid so far, once it's accepted and booked: shown on the figures ("Deposit paid").
  const paid =
    status === "ACCEPTED" && q.eventId
      ? ((await prisma.payment.aggregate({ where: { direction: "IN", booking: { eventId: q.eventId, agencyId: user.agencyId } }, _sum: { amountMinor: true } }))
          ._sum.amountMinor ?? 0)
      : null;
  const deposit = proposalDeposit(q);
  const depositPaid = paid !== null && deposit > 0 && paid >= deposit;
  // Accepted and nobody has dealt with it yet: flagged as new until someone presses Dealt with.
  const isNew = status === "ACCEPTED" && !q.dealtWithAt && !q.supersededById;

  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader
        eyebrow={
          <>
            Proposal {proposalRef(q)}
            {q.enquiry && (
              <>
                {" · "}
                <Link href={`/enquiries?view=all#${q.enquiry.id}`} className="hover:underline">
                  from {q.enquiry.name}&apos;s lead
                </Link>
              </>
            )}
          </>
        }
        title={q.title}
        subtitle={[q.contact?.name, q.lines[0]?.date ? formatDay(q.lines[0].date) : ""].filter(Boolean).join(" · ")}
        actions={
          <>
            {canEdit(q) && (
              <Link href={`/quotes/${q.id}/edit`} className="btn btn-primary">
                Edit
              </Link>
            )}
            {canNewVersion(q) && (
              <ActionForm action={newVersion.bind(null, q.id)}>
                <SubmitButton className="btn" pendingText="Copying…">
                  {status === "SENT" || status === "VIEWED" ? "Change (new version)" : "Duplicate as new version"}
                </SubmitButton>
              </ActionForm>
            )}
            {q.token && (
              <Link href={`/q/${q.token}`} className="btn" target="_blank">
                Customer&apos;s page
              </Link>
            )}
            {q.contact && (
              <Link href={`/contacts/${q.contact.id}`} className="btn">
                Customer
              </Link>
            )}
          </>
        }
      />

      {q.supersededBy && (
        <div className="mb-6 rounded-xl border border-ink-200 bg-white px-4 py-3 text-sm">
          Replaced by{" "}
          <Link href={`/quotes/${q.supersededBy.id}`} className="link">
            version {q.supersededBy.version}
          </Link>
          . This one&apos;s link now tells the customer it has been updated{q.supersededBy.token ? " and points to the new one" : ""}.
        </div>
      )}
      {isNew && (
        <div
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-950"
          data-testid="new-accepted"
        >
          <div>
            <div className="font-semibold">New: accepted {when(q.answeredAt!)}, needs dealing with</div>
            <p className="mt-0.5">
              Check the acts are confirmed and the deposit is on its way{q.event ? ", and send the contract if it needs one" : ""}. Then mark it dealt with so
              it stops being flagged.
            </p>
          </div>
          <ServerForm action={markProposalDealtWith.bind(null, q.id, false)}>
            <button className="btn btn-primary">Dealt with</button>
          </ServerForm>
        </div>
      )}
      {status === "ACCEPTED" && (
        <div className="mb-6 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
          <div className="font-semibold">
            Signed and approved by {q.answerName} on {when(q.answeredAt!)}
          </div>
          {q.answerSignature && (
            <div className="mt-2 inline-block rounded-lg bg-white px-3 py-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={q.answerSignature} alt={`Signature of ${q.answerName}`} className="h-12 max-w-[240px] object-contain" />
            </div>
          )}
          {q.answerNote && <p className="mt-1 whitespace-pre-line">“{q.answerNote}”</p>}
          <p className="mt-1 text-xs text-emerald-900/70">
            Recorded: {q.answerIp || "IP not known"} · {q.answerAgent.slice(0, 80) || "device not known"}
          </p>
          {q.event && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={`/events/${q.event.id}`} className="btn btn-sm btn-primary">
                Open the event
              </Link>
              <Link href={`/events/${q.event.id}#contract`} className="btn btn-sm">
                Send contract to sign
              </Link>
            </div>
          )}
        </div>
      )}
      {status === "DECLINED" && (
        <div className="mb-6 rounded-xl border border-ink-200 bg-white px-4 py-3 text-sm">
          <div className="font-semibold">Declined by the customer on {when(q.answeredAt!)}</div>
          <p className="mt-1 text-ink-600">{q.answerNote ? `“${q.answerNote}”` : "No reason given."}</p>
          {freed && <p className="mt-1 text-ink-600">Cancelled {freed.detail}, so the date isn&apos;t held for them any more.</p>}
          {canNewVersion(q) && <p className="mt-1 text-ink-600">If they come back, press Duplicate as new version and send it.</p>}
        </div>
      )}
      {status === "EXPIRED" && !q.supersededById && (
        <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <div className="font-semibold">Expired with no reply{q.validUntil ? `: it was valid until ${formatDay(q.validUntil)}` : ""}</div>
          {freed && <p className="mt-1">Cancelled {freed.detail}, so the date isn&apos;t held for them any more.</p>}
          {canNewVersion(q) && <p className="mt-1">If they come back, press Duplicate as new version and send it.</p>}
        </div>
      )}

      <div className="mb-8 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat
          label="Customer pays"
          value={
            // A wedding the couple choose on: the way they chose, or each way offered (a cash balance has no VAT).
            choices.length ? (
              chosen ? (
                m(balancePlan(q, chosen).totalMinor)
              ) : (
                <span className="flex flex-col gap-1" data-testid="customer-pays-options">
                  {choices.map((o) => (
                    <span key={o} className="flex items-baseline gap-2">
                      {m(balancePlan(q, o).totalMinor)}
                      {choices.length > 1 && (
                        <span className="text-xs font-normal tracking-normal text-ink-500">{o === "CASH" ? "balance in cash" : "by transfer"}</span>
                      )}
                    </span>
                  ))}
                </span>
              )
            ) : (
              m(t.totalMinor)
            )
          }
          hint={
            [
              paid ? `${m(paid)} paid so far` : "",
              t.bookingFeeMinor ? `incl. ${m(t.bookingFeeMinor)} booking fee` : "",
              // VAT for the way chosen; with a choice still to make it depends on it, so it's shown on each way below.
              ...(() => {
                const vat = choices.length ? (chosen ? balancePlan(q, chosen).vatMinor : 0) : t.vatMinor;
                return [vat ? `VAT ${m(vat)}` : ""];
              })(),
            ]
              .filter(Boolean)
              .join(" · ") || undefined
          }
        />
        <Stat
          label="Deposit"
          value={
            deposit ? (
              <span className="flex flex-wrap items-center gap-2">
                {m(deposit)}
                {paid !== null && (
                  <span
                    className={`badge text-xs tracking-normal ${depositPaid ? "bg-emerald-100 text-emerald-800" : paid > 0 ? "bg-amber-100 text-amber-900" : "bg-ink-100 text-ink-700"}`}
                    data-testid="deposit-stamp"
                  >
                    {depositPaid ? "Paid" : paid > 0 ? `${m(paid)} paid` : "Not paid yet"}
                  </span>
                )}
              </span>
            ) : (
              "None"
            )
          }
          hint={
            [choices.length ? "Your share plus VAT" : "", !depositPaid && q.depositDue ? `Due by ${formatDay(q.depositDue)}` : ""]
              .filter(Boolean)
              .join(" · ") || undefined
          }
        />
        <Stat label="Acts are paid" value={m(t.costMinor)} hint={t.costMissing ? "Some fees not set yet" : "Staff only"} />
        <Stat tone="dark" label="We make" value={m(t.agencyMinor)} hint={t.bookingFeeMinor ? `booking fee ${m(t.bookingFeeMinor)}` : undefined} />
      </div>

      <div className="grid gap-8 xl:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-8">
          <section>
            <h2 className="mb-3 text-[17px] font-semibold tracking-tight">What&apos;s proposed</h2>
            {q.lines.length === 0 ? (
              <p className="card card-pad text-sm text-ink-500">Nothing on it yet. Edit the proposal to add a line.</p>
            ) : (
              <div className="card overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Act</th>
                      <th>When</th>
                      <th>Where</th>
                      <th className="text-right">Price</th>
                      <th className="text-right">Act&apos;s fee</th>
                      <th className="text-right">Makes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.lines.map((l, i) => {
                      const d = t.lines[i];
                      return (
                        <tr key={l.id}>
                          <td>
                            <div className="font-medium">{l.artist?.name ?? <span className="text-amber-800">Act to be confirmed</span>}</div>
                            {l.description && <div className="text-xs text-ink-500">{l.description}</div>}
                            {l.bookingId && (
                              <Link href={`/bookings/${l.bookingId}`} className="text-xs link">
                                Booking
                              </Link>
                            )}
                          </td>
                          <td className="whitespace-nowrap">
                            {l.date ? formatDay(l.date) : "No date"}
                            <div className="text-xs text-ink-500 tabular-nums">
                              {l.arriveTime ? `Arrive ${l.arriveTime} · ` : ""}
                              {l.startTime ? lineTimes(l) : "No time"}
                            </div>
                          </td>
                          <td>{linePlace(l) || "–"}</td>
                          <td className="text-right tabular-nums">
                            {m(d.grossMinor)}
                            {d.vatMinor > 0 && <div className="text-xs text-ink-500">+ VAT {l.vatPct}%</div>}
                          </td>
                          <td className="text-right text-ink-600 tabular-nums">{l.costMinor === null ? "Not set" : m(l.costMinor)}</td>
                          <td className="text-right tabular-nums">{m(d.agencyMinor - d.bookingFeeMinor)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {(q.message || q.terms) && (
            <section className="card card-pad space-y-4 text-sm">
              {q.message && (
                <div>
                  <h3 className="section-title mb-1">Note to the customer</h3>
                  <p className="whitespace-pre-line text-ink-700">{q.message}</p>
                </div>
              )}
              {q.terms && (
                <div>
                  <h3 className="section-title mb-1">
                    Terms
                    {contractType && <span className="ml-2 font-normal text-ink-500">from the {contractType.name}</span>}
                  </h3>
                  <p className="whitespace-pre-line text-ink-700">{q.terms}</p>
                </div>
              )}
            </section>
          )}
        </div>

        <div className="space-y-6">
          {choices.length > 0 && (
            <section className="card card-pad" data-testid="staff-pay-options">
              <h2 className="section-title mb-3">How the couple pay the balance</h2>
              <ul className="space-y-2 text-sm">
                {choices.map((o) => {
                  const p = balancePlan(q, o);
                  return (
                    <li key={o} className={`rounded-xl border p-3 ${chosen === o ? "border-emerald-300 bg-emerald-50" : "border-ink-200"}`}>
                      <div className="flex justify-between gap-3 font-medium">
                        <span>{BALANCE_OPTION_STAFF[o].label}</span>
                        <span className="tabular-nums">{m(p.balanceMinor)}</span>
                      </div>
                      <div className="text-xs text-ink-500 tabular-nums">
                        {m(p.totalMinor)} in all
                        {chosen === o ? " · Their choice" : ""}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {status === "ACCEPTED" && !chosen && <p className="mt-2 text-xs text-ink-500">Accepted before couples chose how to pay.</p>}
            </section>
          )}
          <section className="card card-pad">
            <div className="flex items-center justify-between gap-3">
              <h2 className="section-title">Status</h2>
              <ProposalStatusBadge q={q} today={today} />
            </div>
            <dl className="mt-3 space-y-1.5 text-sm">
              <Line k="Valid until" v={q.validUntil ? formatDay(q.validUntil) : "No end date"} />
              <Line k="When accepted" v={q.tellActs ? "The acts are emailed" : "The acts aren't emailed: tell them yourself"} />
              {q.sentAt && <Line k="Sent" v={`${when(q.sentAt)}${q.sentTo ? ` to ${q.sentTo}` : ", as a link you sent yourself"}`} />}
              {q.viewedAt && <Line k="Opened" v={when(q.viewedAt)} />}
              {q.answeredAt && <Line k={status === "ACCEPTED" ? "Accepted" : "Answered"} v={when(q.answeredAt)} />}
              {q.withdrawnAt && <Line k="Withdrawn" v={when(q.withdrawnAt)} />}
              {status === "ACCEPTED" && (q.answerIp || q.answerAgent) && (
                <Line k="From" v={<span className="break-all text-xs text-ink-500">{[q.answerIp, q.answerAgent].filter(Boolean).join(" · ")}</span>} />
              )}
            </dl>

            {(canSend(q) || canResend(q, today)) && (
              <ActionForm action={sendProposalNow.bind(null, q.id)} className="mt-4 space-y-3 border-t border-ink-100 pt-4">
                <label className="block">
                  <span className="label">Send to</span>
                  <input name="to" type="email" required defaultValue={q.sentTo || q.contact?.email || ""} className="input" />
                </label>
                {notReady && <p className="text-xs text-amber-800">{notReady}</p>}
                {canSend(q) && notSignedNote && (
                  <p className="text-xs text-amber-800" data-testid="proposal-not-signed-up">
                    {notSignedNote}
                  </p>
                )}
                <SubmitButton className={`btn w-full ${canSend(q) ? "btn-primary" : ""}`} pendingText="Sending…">
                  {canSend(q) ? "Send proposal" : "Send it again"}
                </SubmitButton>
                <p className="hint">The email uses your “Your proposal” wording from Settings, Notifications.</p>
              </ActionForm>
            )}
            {canSend(q) && (
              <ActionForm action={getProposalLink.bind(null, q.id)} className="mt-3">
                <SubmitButton className="btn w-full" pendingText="Making the link…">
                  Get a link to send yourself
                </SubmitButton>
                <p className="hint">For WhatsApp, a text or your own email. No email is sent from Gigsaw.</p>
              </ActionForm>
            )}
            {q.token && (
              <div className="mt-4 border-t border-ink-100 pt-4">
                <span className="label">Link to send the customer</span>
                <CopyField value={proposalUrl(q.token)} />
                <p className="hint">Anyone with this link can see the proposal and sign it, so send it only to the customer.</p>
              </div>
            )}
            {canWithdraw(q) && (
              <ServerForm action={withdrawProposal.bind(null, q.id)} className="mt-4">
                <ConfirmButton
                  message="Withdraw this proposal? The customer's link will say it's been withdrawn and they can't accept it."
                  className="btn w-full"
                >
                  Withdraw
                </ConfirmButton>
              </ServerForm>
            )}
            {canEdit(q) && (
              <ServerForm action={deleteDraftProposal.bind(null, q.id)} className="mt-4">
                <ConfirmButton
                  message={q.version > 1 ? "Delete this draft? The version before it goes back to being the live one." : "Delete this draft proposal?"}
                  className="btn btn-danger w-full"
                >
                  Delete draft
                </ConfirmButton>
              </ServerForm>
            )}
          </section>

          {versions.length > 1 && (
            <section className="card card-pad">
              <h2 className="section-title mb-3">Versions</h2>
              <ul className="space-y-2 text-sm">
                {versions.map((v) => (
                  <li key={v.id} className="flex items-center justify-between gap-3">
                    <Link href={`/quotes/${v.id}`} className={v.id === q.id ? "font-semibold" : "link"}>
                      Version {v.version}
                      {v.id === latest.id ? " (latest)" : ""}
                    </Link>
                    <ProposalStatusBadge q={v} today={today} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="card card-pad">
            <h2 className="section-title mb-3">History</h2>
            {activity.length === 0 ? (
              <p className="text-sm text-ink-500">Nothing yet.</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {activity.map((a) => (
                  <li key={a.id}>
                    {/* No one signed in: the customer, or Gigsaw itself (an expiry, a held date freed). */}
                    {a.user?.name ? `${a.user.name} ${a.action}` : a.action.charAt(0).toUpperCase() + a.action.slice(1)}
                    {a.detail && <span className="text-ink-500"> · {a.detail}</span>}
                    <div className="font-mono text-[11px] text-ink-400">{when(a.createdAt)}</div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Line({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-500">{k}</dt>
      <dd className="text-right">{v}</dd>
    </div>
  );
}
