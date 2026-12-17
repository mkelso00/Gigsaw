import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { addAgencyAdmin, resendWelcome, resetUserPassword, setAgencyUserRole, setStatementPaid, updateAgency } from "@/actions/owner";
import { ActionForm, SubmitButton, ServerForm } from "@/components/forms";
import Link from "next/link";
import { SetupBar } from "@/components/setup-progress";
import { loadSetupProgress } from "@/lib/setup-guide";
import { Icon } from "@/components/icons";
import { Badge, SettingsCard, SettingsSection } from "@/components/settings-ui";
import { Field } from "@/components/ui";
import { requireOwner } from "@/lib/auth";
import { gigMonth, monthLabel, monthSearchWindow, notBilledReason, shiftMonth } from "@/lib/billing";
import { formatDate } from "@/lib/time";
import { BOOKING_STATUS_LABELS, type BookingStatus } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { userCharge } from "@/lib/seats";
import { billingState } from "@/lib/subscription";
import { usageForMonth } from "@/lib/usage";
import { PlanSection } from "./plan-section";

export const metadata: Metadata = { title: "Business" };
export const dynamic = "force-dynamic";

export default async function OwnerAgencyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  await requireOwner();
  const { id } = await params;
  const { created } = await searchParams;
  const agency = await prisma.agency.findUnique({
    where: { id },
    include: {
      users: { where: { demo: false }, orderBy: [{ role: "asc" }, { name: "asc" }] },
      statements: { orderBy: { month: "desc" }, take: 24 },
      _count: { select: { artists: true, venues: true, contacts: true, bookings: true } },
    },
  });
  if (!agency) notFound();

  // Usage for the last six months, newest first.
  const thisMonth = new Date().toISOString().slice(0, 7);
  // A year at a glance: the last three months, this one and the next eight (bookings already on the books).
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(thisMonth, i - 3));
  const usage = await Promise.all(months.map((m) => usageForMonth(m, agency.id).then((u) => u.get(agency.id)?.count ?? 0)));
  // Every booking this month, demo and archived included, with whether it's counted and why not.
  const now = new Date();
  const monthRows = (
    await prisma.booking.findMany({
      where: { agencyId: agency.id, arriveBy: monthSearchWindow(thisMonth), archivedAt: undefined },
      select: {
        id: true,
        reference: true,
        status: true,
        demo: true,
        arriveBy: true,
        timezone: true,
        artistId: true,
        archivedAt: true,
        artist: { select: { name: true } },
        checkIns: { where: { kind: "ARRIVED" }, select: { id: true }, take: 1 },
      },
      orderBy: { arriveBy: "asc" },
    })
  )
    .filter((b) => gigMonth(b) === thisMonth)
    .map((b) => ({ ...b, why: notBilledReason({ ...b, arrived: b.checkIns.length > 0, hasAct: !!b.artistId }, now) }));
  // Setup progress, for businesses added since the guided setup (src/lib/setup-guide.ts).
  const setupSettings = await prisma.settings.findUnique({ where: { agencyId: agency.id }, select: { setupGuideAt: true, setupWizardDoneAt: true } });
  const setup = setupSettings?.setupGuideAt ? await loadSetupProgress(agency.id) : null;
  const money = (m: number) => formatMoney(m, agency.billingCurrency);
  const staff = agency.users.filter((u) => u.role !== "ARTIST");
  const artists = agency.users.filter((u) => u.role === "ARTIST");
  const seats = userCharge(agency, staff.length);
  const billing = billingState(agency);

  const initials = (name: string) =>
    name
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();

  return (
    <div className="mx-auto max-w-[880px]">
      <Link href="/owner" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-950">
        <Icon name="back" className="h-4 w-4" />
        Businesses
      </Link>
      <div className="mb-8 flex flex-wrap items-center gap-3">
        <h1 className="text-[28px] leading-tight font-bold tracking-[-0.015em]">{agency.name}</h1>
        <span className={`badge ${agency.status === "ACTIVE" ? "bg-volt-100 text-volt-700" : "bg-rose-100 text-rose-800"}`}>
          {agency.status === "ACTIVE" ? "Active" : "Suspended"}
        </span>
        <p className="w-full text-[15px] text-ink-500">
          {billing.mode !== "INVOICE" ? billing.label : `${money(agency.pricePerGigMinor)} per booking, by invoice`} · {agency._count.bookings} bookings ·{" "}
          {agency._count.artists} acts
        </p>
      </div>

      {created && (
        <div className="mb-8 flex items-start gap-3 rounded-[var(--radius-card)] border border-volt-200 bg-volt-100 px-5 py-4 text-sm text-ink-900">
          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-volt-500" />
          Business created. If you ticked the welcome email, the admin has a link to set their password and sign in.
        </div>
      )}

      <div className="space-y-10">
        {setup && (
          <SettingsSection
            title="Setup"
            description={
              setupSettings?.setupWizardDoneAt
                ? "How far through Getting started they are. Steps tick themselves off from their own data."
                : "They haven't finished the first-sign-in setup yet."
            }
          >
            <div className="card card-pad" data-testid="owner-setup">
              <div className="mb-2 flex items-baseline justify-between text-sm">
                <span className="font-medium">
                  {setup.finished} of {setup.total} done
                </span>
                {setup.next && <span className="text-ink-500">Next: {setup.next.title}</span>}
              </div>
              <SetupBar progress={setup} />
              <ul className="mt-4 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
                {setup.steps.map((st) => (
                  <li key={st.key} className="flex items-center gap-2">
                    <span className={st.done ? "text-emerald-600" : st.skipped ? "text-ink-400" : "text-ink-300"} aria-hidden>
                      {st.done ? "✓" : st.skipped ? "–" : "○"}
                    </span>
                    <span className={st.done || st.skipped ? "text-ink-500" : ""}>
                      {st.title}
                      {st.skipped && " (skipped)"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </SettingsSection>
        )}
        <PlanSection agency={agency} staffCount={staff.length} />
        <SettingsSection title="Usage" description="Bookings that count each month, from three months ago to eight months ahead.">
          <div className="card overflow-x-auto">
            <div className="flex min-w-[640px] items-end gap-1 px-4 pt-5 pb-3">
              {months.map((m, i) => {
                const n = usage[i];
                const top = Math.max(1, ...usage);
                const current = m === thisMonth;
                const future = m > thisMonth;
                return (
                  <div
                    key={m}
                    className="flex flex-1 flex-col items-center gap-1.5"
                    title={`${monthLabel(m)}: ${n} booking${n === 1 ? "" : "s"}, ${money(n * agency.pricePerGigMinor + seats.monthlyMinor)}`}
                  >
                    <span className={`font-mono text-xs tabular-nums ${n ? "text-ink-950" : "text-ink-300"}`}>{n}</span>
                    <span className="flex h-16 w-full items-end justify-center">
                      <span
                        className={`w-3/5 rounded-t ${current ? "bg-volt-400 shadow-[0_0_8px_var(--color-volt-400)]" : future ? "bg-volt-200" : "bg-ink-300"}`}
                        style={{ height: `${n ? Math.max(8, (n / top) * 100) : 4}%` }}
                      />
                    </span>
                    <span className={`font-mono text-[10px] tracking-[0.08em] uppercase ${current ? "font-semibold text-ink-950" : "text-ink-400"}`}>
                      {monthLabel(m).slice(0, 3)}
                      {m.endsWith("-01") ? ` ${m.slice(2, 4)}` : ""}
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="border-t border-ink-100 px-4 py-2.5 text-xs text-ink-500">
              {billing.mode === "INVOICE" && (
                <>
                  This month so far:{" "}
                  <span className="font-mono font-semibold text-ink-950">{money(usage[3] * agency.pricePerGigMinor + seats.monthlyMinor)}</span>.{" "}
                </>
              )}
              Pale bars are bookings already made for the months ahead; they&apos;re billed in their own month.
            </p>
          </div>
          {monthRows.length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-ink-500 hover:text-ink-950">
                What&apos;s counted in {monthLabel(thisMonth)}: {monthRows.filter((r) => !r.why).length} of {monthRows.length} bookings
              </summary>
              <div className="card motion-page-in mt-3 divide-y divide-ink-100">
                {monthRows.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm">
                    <span className="w-20 font-mono text-ink-500">{r.reference}</span>
                    <span className="min-w-0 flex-1 truncate">
                      {r.artist?.name ?? "No act"} · {formatDate(r.arriveBy, r.timezone)} · {BOOKING_STATUS_LABELS[r.status as BookingStatus] ?? r.status}
                      {r.archivedAt && <span className="text-ink-400"> · archived</span>}
                    </span>
                    {r.why ? <Badge>{r.why}</Badge> : <Badge tone="green">Counted</Badge>}
                  </div>
                ))}
              </div>
            </details>
          )}
        </SettingsSection>

        <SettingsSection title="Internal users" description="Admins and agents who sign in to this business.">
          <SettingsCard>
            {staff.map((u) => (
              <div key={u.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ink-950 text-xs font-semibold text-volt-300">
                  {initials(u.name)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {u.name}
                    <Badge>{u.role === "ADMIN" ? "Admin" : "Agent"}</Badge>
                    {u.isOwner && <Badge tone="green">Owner</Badge>}
                    {!u.passwordHash && <Badge tone="amber">Hasn&apos;t set a password</Badge>}
                  </span>
                  <span className="block truncate text-sm text-ink-500">{u.email}</span>
                </span>
                {!u.isOwner && (
                  <div className="flex w-full items-center gap-2 pl-[52px] sm:w-auto sm:pl-0">
                    <ServerForm action={resendWelcome.bind(null, u.id)}>
                      <button className="btn btn-sm">Resend welcome</button>
                    </ServerForm>
                    <ActionForm action={setAgencyUserRole.bind(null, u.id, u.role === "ADMIN" ? "AGENT" : "ADMIN")}>
                      <SubmitButton className="btn btn-sm" pendingText="Saving…">
                        {u.role === "ADMIN" ? "Make agent" : "Make admin"}
                      </SubmitButton>
                    </ActionForm>
                    <details className="relative">
                      <summary className="btn btn-sm cursor-pointer list-none [&::-webkit-details-marker]:hidden">Set password</summary>
                      <ActionForm
                        action={resetUserPassword.bind(null, u.id)}
                        className="motion-page-in absolute right-0 z-20 mt-2 w-72 space-y-3 rounded-xl border border-ink-200 bg-white p-4 shadow-xl"
                      >
                        <Field label="New password" hint="At least 8 characters. Signs them out everywhere.">
                          <input name="password" type="text" minLength={8} required autoComplete="off" className="input" />
                        </Field>
                        <SubmitButton className="btn btn-primary w-full">Set password</SubmitButton>
                      </ActionForm>
                    </details>
                  </div>
                )}
              </div>
            ))}
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 text-sm font-medium text-ink-700 hover:bg-ink-50 [&::-webkit-details-marker]:hidden">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-dashed border-ink-300 text-ink-500">
                  <Icon name="plus" className="h-4 w-4" />
                </span>
                Add an admin
              </summary>
              <ActionForm action={addAgencyAdmin.bind(null, agency.id)} className="motion-page-in grid gap-4 border-t border-ink-100 px-5 py-5 sm:grid-cols-2">
                <Field label="Name">
                  <input name="name" required className="input" />
                </Field>
                <Field label="Email">
                  <input name="email" type="email" required className="input" />
                </Field>
                <Field label="Password" hint="Optional. Leave blank and they set their own from the welcome email." className="sm:col-span-2">
                  <input name="password" type="text" minLength={8} autoComplete="off" className="input" />
                </Field>
                <div className="flex justify-end sm:col-span-2">
                  <SubmitButton pendingText="Adding…">Add and send welcome</SubmitButton>
                </div>
              </ActionForm>
            </details>
          </SettingsCard>
          {artists.length > 0 && (
            <p className="mt-2 text-xs text-ink-500">
              Plus {artists.length} act app login{artists.length === 1 ? "" : "s"}, which are always free.
            </p>
          )}
        </SettingsSection>

        <ActionForm action={updateAgency.bind(null, agency.id)} saveBar className="space-y-10">
          <SettingsSection title="Business">
            <div className="card card-pad grid gap-4 sm:grid-cols-2">
              <Field label="Business name">
                <input name="name" required defaultValue={agency.name} className="input" />
              </Field>
              <Field label="Status" hint="Suspended businesses can't sign in. Their data is kept.">
                <select name="status" defaultValue={agency.status} className="input">
                  <option value="ACTIVE">Active</option>
                  <option value="SUSPENDED">Suspended</option>
                </select>
              </Field>
              <Field label="Billing email" hint="Where statements go" className="sm:col-span-2">
                <input name="billingEmail" type="email" defaultValue={agency.billingEmail} className="input" />
              </Field>
            </div>
          </SettingsSection>

          <SettingsSection title="Private notes" description="Only owners see these.">
            <SettingsCard pad>
              <textarea name="ownerNotes" rows={3} defaultValue={agency.ownerNotes} aria-label="Private notes" className="input" />
            </SettingsCard>
          </SettingsSection>
        </ActionForm>

        <SettingsSection title="Statements" description="Issued from Billing once a month is over.">
          {agency.statements.length === 0 ? (
            <SettingsCard pad>
              <p className="text-sm text-ink-500">None yet.</p>
            </SettingsCard>
          ) : (
            <SettingsCard>
              {agency.statements.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 text-sm">
                  <span className="w-32 font-medium">{monthLabel(s.month)}</span>
                  <span className="flex-1 text-ink-500">
                    {s.gigCount} booking{s.gigCount === 1 ? "" : "s"} at {formatMoney(s.pricePerGigMinor, s.currency)}
                    {s.extraUsers ? ` + ${s.extraUsers} extra user${s.extraUsers === 1 ? "" : "s"}` : ""}
                  </span>
                  <span className="font-mono font-semibold tabular-nums">{formatMoney(s.amountMinor, s.currency)}</span>
                  <Badge tone={s.status === "PAID" ? "green" : "amber"}>{s.status === "PAID" ? "Paid" : "Unpaid"}</Badge>
                  <ServerForm action={setStatementPaid.bind(null, s.id, s.status !== "PAID")}>
                    <button className="btn btn-sm">{s.status === "PAID" ? "Mark unpaid" : "Mark paid"}</button>
                  </ServerForm>
                </div>
              ))}
            </SettingsCard>
          )}
        </SettingsSection>
      </div>
    </div>
  );
}
