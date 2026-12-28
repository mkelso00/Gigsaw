import { daysOf, gigDate } from "@/lib/multi-day";
import { dayLabel } from "./day-label";
import Link from "next/link";
import { addEventAct } from "@/actions/events";
import { ActionForm, SubmitButton } from "@/components/forms";
import { ArtistDot, StatusBadge } from "@/components/ui";
import { BOOKING_STATUS_LABELS, actName } from "@/lib/constants";
import { dealBreakdown, formatMoney } from "@/lib/money";
import { localTime } from "@/lib/time";
import type { EventPageData, EventView } from "../_data";

/** Each act's booking with its sale and cost, and the form to add another act. */
export function ActsSection({
  event: e,
  acts,
  currency,
  defaultCurrency,
  defaultVatPct = 0,
}: {
  event: EventView;
  acts: EventPageData["acts"];
  currency: string;
  defaultCurrency: string;
  /** VAT on sales from Settings, when the event's last act has none to copy. */
  defaultVatPct?: number;
}) {
  const m = (x: number) => formatMoney(x, currency);
  const lastBooking = e.bookings.at(-1);
  return (
    <section>
      <h2 className="mb-3 text-[17px] font-semibold tracking-tight">Acts</h2>
      <div className="card overflow-x-auto">
        {e.bookings.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>Act</th>
                <th>Arrive</th>
                <th>On</th>
                <th>Status</th>
                <th className="text-right">Sale</th>
                <th className="text-right">Cost</th>
              </tr>
            </thead>
            <tbody>
              {e.bookings.map((b) => {
                const d = dealBreakdown(b);
                return (
                  <tr key={b.id} id={`gig-${b.id}`} className={`scroll-mt-24 target:bg-volt-50 ${b.status === "CANCELLED" ? "opacity-50" : ""}`}>
                    <td>
                      <Link href={`/bookings/${b.id}`} className="flex items-center gap-2 font-medium hover:underline">
                        <ArtistDot colour={b.artist?.colour ?? "#a2a199"} />
                        {actName(b)}
                      </Link>
                      <div className="pl-[18px] text-xs text-ink-500">
                        {b.reference}
                        {/* Over several days: which day (or days) this act is on. */}
                        {e.endDate && <span data-testid="event-act-days"> · {gigDate(b)}</span>}
                      </div>
                    </td>
                    <td className="tabular-nums">{localTime(b.arriveBy, b.timezone)}</td>
                    <td className="tabular-nums">
                      {localTime(b.setStart, b.timezone)}
                      {b.setEnd ? `–${localTime(b.setEnd, b.timezone)}` : ""}
                    </td>
                    <td>
                      <StatusBadge status={b.status} />
                      {b.customerToldAt && <div className="mt-1 text-xs text-emerald-700">Customer told</div>}
                      {b.offerResponse === "DECLINED" && b.status === "AWAITING" && <div className="mt-1 text-xs font-medium text-rose-700">Act declined</div>}
                    </td>
                    <td className="text-right tabular-nums">{m(d.totalDueMinor)}</td>
                    <td className="text-right tabular-nums text-ink-600">{m(d.artistMinor)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {/* Closed until asked for once there's an act, so it isn't mistaken for the booked act's details. */}
        <details className={`group p-5 ${e.bookings.length ? "border-t border-ink-100" : ""}`} open={!e.bookings.length} data-testid="add-event-act">
          <summary className="btn btn-sm w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden">
            <span className="transition group-open:rotate-45" aria-hidden>
              +
            </span>
            {e.bookings.length ? "Add another act" : "Add an act"}
          </summary>
          <ActionForm action={addEventAct.bind(null, e.id)} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="sm:col-span-2">
              <span className="label">Act</span>
              <select name="artistId" defaultValue="" className="input">
                <option value="">No act yet (add later)</option>
                {acts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.note ? `${a.name} (${a.note})` : a.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="label">Status</span>
              <select name="status" defaultValue="PENDING" className="input">
                {(["PENDING", "AWAITING", "CONFIRMED", "HOLD", "ENQUIRY"] as const).map((s) => (
                  <option key={s} value={s}>
                    {BOOKING_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="label">VAT %</span>
              <input name="vatPct" inputMode="decimal" defaultValue={lastBooking?.vatPct || defaultVatPct || ""} placeholder="0" className="input" />
            </label>
            {e.endDate && (
              <>
                <label>
                  <span className="label">Day</span>
                  <select name="day" defaultValue={e.date} className="input" data-testid="event-act-day">
                    {daysOf(e.date, e.endDate).map((d, n) => (
                      <option key={d} value={d}>
                        Day {n + 1}: {dayLabel(d, { weekday: "short", day: "numeric", month: "short" })}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="label">Until</span>
                  <select name="lastDay" defaultValue="" className="input" data-testid="event-act-until">
                    <option value="">Just that day</option>
                    {daysOf(e.date, e.endDate)
                      .slice(1)
                      .map((d) => (
                        <option key={d} value={d}>
                          Through {dayLabel(d, { weekday: "short", day: "numeric", month: "short" })}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            )}
            <label>
              <span className="label">Arrive</span>
              <input name="arriveTime" type="time" className="input" />
            </label>
            <label>
              <span className="label">On</span>
              <input name="startTime" type="time" required className="input" />
            </label>
            <label>
              <span className="label">Finish</span>
              <input name="endTime" type="time" className="input" />
            </label>
            <div />
            <label>
              <span className="label">Sale ({defaultCurrency})</span>
              <input name="sale" inputMode="decimal" placeholder="What the customer pays" className="input" />
            </label>
            <label>
              <span className="label">Cost</span>
              <input name="cost" inputMode="decimal" placeholder="The act's fee" className="input" />
            </label>
            <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="notify" defaultChecked className="h-4 w-4" />
                Tell the act
              </label>
              <SubmitButton className="btn btn-primary ml-auto" pendingText="Adding…">
                Add act
              </SubmitButton>
            </div>
          </ActionForm>
          <p className="hint">Each act gets its own booking: they see their times, the plan below and their own fee (the cost). Never the sale.</p>
        </details>
      </div>
    </section>
  );
}
