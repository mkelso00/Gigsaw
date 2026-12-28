import type { Metadata } from "next";
import Link from "next/link";
import { addTimeOff, removeTimeOff } from "@/actions/time-off";
import { ActionForm, ConfirmButton, ServerForm, SubmitButton } from "@/components/forms";
import { PageHeader } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { blockLength, formatRange } from "@/lib/availability";
import { getSettings, prisma } from "@/lib/db";
import { isDateKey } from "@/lib/rota";
import { addDaysToKey, localDateKey } from "@/lib/time";

export const metadata: Metadata = { title: "Time off" };

/** The team's time off: book it for yourself or a colleague, and see who's off coming up. It shows on the calendar. */
export default async function TimeOffPage({ searchParams }: { searchParams: Promise<{ date?: string; show?: string }> }) {
  const user = await requireStaff();
  const sp = await searchParams;
  const settings = await getSettings(user.agencyId);
  const today = localDateKey(new Date(), settings.defaultTimezone);
  const past = sp.show === "past";
  const [team, rows] = await Promise.all([
    prisma.user.findMany({
      where: { agencyId: user.agencyId, role: { in: ["ADMIN", "AGENT"] }, demo: false },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.staffTimeOff.findMany({
      where: { agencyId: user.agencyId, endDate: past ? { lt: today, gte: addDaysToKey(today, -365) } : { gte: today } },
      include: { user: { select: { name: true } } },
      orderBy: past ? [{ startDate: "desc" }] : [{ startDate: "asc" }],
      take: 300,
    }),
  ]);
  const start = sp.date && isDateKey(sp.date) ? sp.date : "";

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Time off"
        subtitle="Book holidays and days off for anyone in the team. They show on the calendar, so everyone can see who's on and who's off."
        actions={
          <Link href="/calendar" className="btn">
            Calendar
          </Link>
        }
      />

      <section className="card card-pad mb-6" id="book">
        <h2 className="section-title">Book time off</h2>
        <ActionForm action={addTimeOff} className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className="label">Who</span>
            <select name="userId" defaultValue={user.id} className="input" data-testid="time-off-who">
              {team.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.id === user.id ? " (you)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="label">From</span>
            <input type="date" name="startDate" required defaultValue={start} className="input" />
          </label>
          <label>
            <span className="label">To (leave blank for one day)</span>
            <input type="date" name="endDate" className="input" />
          </label>
          <label className="sm:col-span-2">
            <span className="label">Note (optional)</span>
            <input name="note" maxLength={200} placeholder="e.g. Holiday, Sick, Dentist" className="input" />
          </label>
          <SubmitButton className="btn btn-primary w-fit">Book time off</SubmitButton>
        </ActionForm>
      </section>

      <div className="mb-3 inline-flex gap-1 rounded-xl border border-ink-200 bg-white p-1 text-sm">
        {(
          [
            ["", "Coming up"],
            ["past", "Past year"],
          ] as const
        ).map(([v, label]) => (
          <Link
            key={v}
            href={v ? `/time-off?show=${v}` : "/time-off"}
            className={`rounded-lg px-3 py-1.5 ${sp.show === v || (!v && !past) ? "bg-ink-950 text-white" : "text-ink-600 hover:text-ink-950"}`}
          >
            {label}
          </Link>
        ))}
      </div>
      <section className="card" data-testid="time-off-list">
        {rows.length ? (
          <ul className="divide-y divide-ink-100 text-sm">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <div className="font-medium">
                    {r.user.name} <span className="font-normal text-ink-500">· {formatRange(r.startDate, r.endDate)}</span>
                    {blockLength(r) > 1 && <span className="font-normal text-ink-500"> · {blockLength(r)} days</span>}
                  </div>
                  <div className="truncate text-xs text-ink-500">
                    {r.note || "No note"}
                    {r.startDate <= today && today <= r.endDate ? " · off now" : ""}
                  </div>
                </div>
                <ServerForm action={removeTimeOff.bind(null, r.id)}>
                  <ConfirmButton message={`Remove ${r.user.name}'s time off, ${formatRange(r.startDate, r.endDate)}?`} className="btn btn-sm">
                    Remove
                  </ConfirmButton>
                </ServerForm>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-6 text-sm text-ink-500">{past ? "No time off in the past year." : "Nobody has time off booked."}</p>
        )}
      </section>
    </div>
  );
}
