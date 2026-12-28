import type { Booking, Settings } from "@prisma/client";
import { AlsoChangePanel, type AlsoChange } from "@/components/also-change-panel";
import { ClientLeadPicker, type LeadOption, type LeadPayer } from "@/components/client-lead-picker";
import { Combobox } from "@/components/combobox";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Field } from "@/components/ui";
import { MoneyFields } from "@/components/money-fields";
import { BOOKING_STATUSES, BOOKING_STATUS_LABELS, CURRENCIES, EVENT_TYPES, EVENT_TYPE_LABELS, TIMEZONES } from "@/lib/constants";
import type { FormState } from "@/lib/forms";
import { dealBreakdown, minorToInput } from "@/lib/money";
import { localDateKey, localTime } from "@/lib/time";

type Option = { id: string; name: string };

export function BookingForm({
  action,
  booking,
  artists,
  venues,
  promoters,
  people,
  agents,
  settings,
  defaults = {},
  alsoChange,
}: {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  booking?: Booking;
  // `detail`: "Not signed up" or "Approved" (src/lib/book-signed-up.ts).
  artists: (Option & { detail?: string })[];
  venues: (Option & { city: string; leadContactId: string | null })[];
  promoters: (Option & Omit<LeadPayer, "id" | "name">)[];
  /** The people at venues and companies, for the client's lead contact. */
  people: LeadOption[];
  agents: Option[];
  settings: Settings;
  /** Starting values for a new booking, e.g. from the calendar or an act who said they're free. */
  defaults?: {
    artistId?: string;
    venueId?: string;
    promoterId?: string;
    date?: string;
    arriveTime?: string;
    setStartTime?: string;
    setEndTime?: string;
    eventType?: string;
    cost?: string;
    /** Who's lead agent on a new booking: the person the user hands their bookings to (Profile), if anyone. */
    agentId?: string;
  };
  /** Editing a booking at a venue: offer to copy the changes to the venue's other upcoming bookings. */
  alsoChange?: AlsoChange;
}) {
  const tz = booking?.timezone ?? settings.defaultTimezone;
  const t = (d: Date | null | undefined) => (d ? localTime(d, tz) : "");
  const cur = booking?.currency ?? settings.defaultCurrency;

  return (
    <ActionForm action={action} className="space-y-6">
      <section className="card card-pad space-y-4">
        <h2 className="section-title">The booking</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Act" htmlFor="bf-act" hint="Leave empty while you set the booking up; add the act later">
            <Combobox
              id="bf-act"
              name="artistId"
              options={artists}
              defaultValue={booking?.artistId ?? defaults.artistId ?? ""}
              emptyLabel="No act yet (needs an act)"
              placeholder="Type an act's name"
            />
          </Field>
          <Field label="Booking type" hint={booking ? undefined : "Wedding makes it a wedding, with its own page, planner and emails, under Wedding bookings"}>
            <select name="eventType" defaultValue={booking?.eventType ?? defaults.eventType ?? "GIG"} className="input">
              {EVENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {EVENT_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Event name" hint="Optional, e.g. a festival, tour or the couple's names">
            <input name="eventName" defaultValue={booking?.eventName} className="input" />
          </Field>
          <Field label="Status" hint="Awaiting confirmation sends the act an offer to accept or decline">
            <select name="status" defaultValue={booking?.status ?? "PENDING"} className="input">
              {BOOKING_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {BOOKING_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Lead agent" hint="The internal user looking after it">
            <select name="agentId" defaultValue={booking?.agentId ?? defaults.agentId ?? ""} className="input">
              <option value="">Me</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Venue"
            htmlFor="bf-venue"
            hint={
              venues.length
                ? "Needed, except for a wedding at a place that isn't listed (add the place on the wedding). Otherwise not listed? Add it under Venues first."
                : "Add venues under Venues first"
            }
          >
            <Combobox
              id="bf-venue"
              name="venueId"
              options={venues.map((v) => ({ id: v.id, name: v.name, detail: v.city }))}
              defaultValue={booking?.venueId ?? defaults.venueId ?? ""}
              // A gig that has a venue keeps one. A new one needs one too, checked on saving, as a new wedding can be at a
              // place that isn't listed.
              required={!!booking?.venueId}
              emptyLabel={booking && !booking.venueId ? "No venue yet" : undefined}
              placeholder="Type a venue or town"
            />
          </Field>
          <Field
            label="Who pays (optional)"
            htmlFor="bf-payer"
            hint={
              <>
                The venue&apos;s company, or the couple or client for weddings and parties.{" "}
                <a href="/contacts/new?type=CLIENT" target="_blank" className="underline">
                  Add a private customer
                </a>
              </>
            }
          >
            <Combobox
              id="bf-payer"
              name="promoterId"
              options={promoters.map((p) => ({ id: p.id, name: p.name, detail: p.company }))}
              defaultValue={booking?.promoterId ?? defaults.promoterId ?? ""}
              emptyLabel="Not set yet"
              placeholder="Type a company or customer"
            />
          </Field>
          <Field
            label="Client's lead contact"
            htmlFor="bf-client-lead"
            className="sm:col-span-2"
            hint={
              <>
                Who deals with this booking for the client, so arrival notes, confirmations and contracts go to them, not the owners.{" "}
                <a href="/people/new" target="_blank" className="underline">
                  Add a person
                </a>
              </>
            }
          >
            <ClientLeadPicker people={people} venues={venues} payers={promoters} defaultValue={booking?.clientContactId ?? ""} inEvent={!!booking?.eventId} />
          </Field>
        </div>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-ink-200 p-4 hover:border-ink-300">
          <input
            type="checkbox"
            name="notifyClientOnArrival"
            defaultChecked={booking?.notifyClientOnArrival ?? true}
            className="mt-0.5 h-4 w-4 accent-ink-950"
          />
          <span>
            <span className="block text-sm font-medium">Tell the client when the act arrives</span>
            <span className="block text-xs text-ink-500">
              Sends the client&apos;s lead contact (or the client) a short email and text when the artist checks in. Couples at weddings aren&apos;t sent one.
            </span>
          </span>
        </label>
      </section>

      <section className="card card-pad space-y-4">
        <div>
          <h2 className="section-title">Times</h2>
          <p className="text-sm text-slate-500">
            Use the venue&apos;s local time. A finish after midnight rolls into the next day by itself. For a booking over several days, add the last day: the
            times are for each day. Leave <strong>arrive by</strong> empty and it&apos;s 30 minutes before the start; arrival tracking measures against it.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Field label="Date">
            <input type="date" name="date" required defaultValue={booking ? localDateKey(booking.arriveBy, tz) : defaults.date} className="input" />
          </Field>
          <Field label="Last day (optional)" hint="Over several days, e.g. a weekend festival">
            <input type="date" name="lastDay" defaultValue={booking?.lastDay ?? ""} className="input" />
          </Field>
          <Field label="Start">
            <input type="time" name="setStartTime" required defaultValue={t(booking?.setStart) || defaults.setStartTime || "20:00"} className="input" />
          </Field>
          <Field label="Finish">
            <input type="time" name="setEndTime" defaultValue={t(booking?.setEnd) || defaults.setEndTime} className="input" />
          </Field>
          <Field label="Arrive by (optional)" hint="For an early arrival, e.g. a wedding or an opening">
            <input type="time" name="arriveTime" defaultValue={booking ? t(booking.arriveBy) : defaults.arriveTime} className="input" />
          </Field>
          <Field label="Soundcheck (optional)">
            <input type="time" name="soundcheckTime" defaultValue={t(booking?.soundcheckAt)} className="input" />
          </Field>
        </div>
        <Field label="Time zone (only used when no venue is chosen)" className="max-w-xs">
          <select name="timezone" defaultValue={tz} className="input">
            {TIMEZONES.map((z) => (
              <option key={z} value={z}>
                {z.replace("_", " ")}
              </option>
            ))}
          </select>
        </Field>
      </section>

      <section className="card card-pad space-y-4">
        <h2 className="section-title">Money</h2>
        <MoneyFields
          currency={cur}
          currencies={CURRENCIES}
          sale={minorToInput(booking?.feeMinor, cur)}
          cost={
            booking ? minorToInput(booking.dealType === "BUY_SELL" ? booking.artistFeeMinor : dealBreakdown(booking).artistMinor, cur) : (defaults.cost ?? "")
          }
          vatPct={booking?.vatPct ?? settings.defaultVatPct}
          bookingFee={booking ? minorToInput(booking.bookingFeeMinor || null, cur) : ""}
          feeDefaults={booking ? undefined : { bookingFeeMinor: settings.bookingFeeMinor, bookingFeeFor: settings.bookingFeeFor }}
          moreInUse={!!(booking && (booking.depositMinor || booking.dealNotes || booking.radiusKm || booking.radiusDays))}
          more={
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Deposit">
                  <input name="deposit" inputMode="decimal" defaultValue={minorToInput(booking?.depositMinor, cur)} placeholder="0.00" className="input" />
                </Field>
                <Field label="Deposit due">
                  <input
                    type="date"
                    name="depositDueDate"
                    defaultValue={booking?.depositDueDate ? localDateKey(booking.depositDueDate, tz) : ""}
                    className="input"
                  />
                </Field>
              </div>
              <Field label="Money notes" hint="Anything extra agreed, e.g. food, parking, extra set">
                <textarea name="dealNotes" rows={2} defaultValue={booking?.dealNotes} className="input" />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Radius clause (km)">
                  <input name="radiusKm" inputMode="numeric" defaultValue={booking?.radiusKm ?? ""} className="input" />
                </Field>
                <Field label="Radius clause (days either side)">
                  <input name="radiusDays" inputMode="numeric" defaultValue={booking?.radiusDays ?? ""} className="input" />
                </Field>
              </div>
            </>
          }
        />
      </section>

      <section className="card card-pad space-y-4">
        <div>
          <h2 className="section-title">Itinerary</h2>
          <p className="text-sm text-slate-500">The artist sees this in their app.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Travel">
            <textarea name="travel" rows={3} defaultValue={booking?.travel} placeholder="Trains, flights, pick-ups" className="input" />
          </Field>
          <Field label="Accommodation">
            <textarea name="accommodation" rows={3} defaultValue={booking?.accommodation} className="input" />
          </Field>
          <Field label="Day of show contact">
            <textarea name="dayContact" rows={2} defaultValue={booking?.dayContact} placeholder="Name and phone number" className="input" />
          </Field>
          <Field label="Hospitality and rider notes">
            <textarea name="hospitality" rows={2} defaultValue={booking?.hospitality} className="input" />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Internal notes" hint="Not shown to the act">
            <textarea name="notes" rows={3} defaultValue={booking?.notes} className="input" />
          </Field>
          <Field label="Tags" hint="Comma separated, e.g. festival, private">
            <input name="tags" defaultValue={booking?.tags} className="input" />
          </Field>
        </div>
      </section>

      {booking && (
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-volt-400 bg-volt-100/60 p-4">
          <input type="checkbox" name="notifyArtist" defaultChecked className="mt-0.5 h-4 w-4 accent-ink-950" />
          <span>
            <span className="block text-sm font-medium">Let the artist know what changed</span>
            <span className="block text-xs text-ink-600">If the date, times, venue or their fee change, they get an email and text showing old and new.</span>
          </span>
        </label>
      )}

      {booking && alsoChange && <AlsoChangePanel {...alsoChange} />}

      <div className="flex justify-end">
        <SubmitButton>{booking ? "Save changes" : "Create booking"}</SubmitButton>
      </div>
    </ActionForm>
  );
}
