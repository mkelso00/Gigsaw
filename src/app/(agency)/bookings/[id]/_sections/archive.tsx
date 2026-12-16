import { deleteBooking, deleteBookingScope } from "@/actions/bookings";
import { ConfirmButton, ServerForm } from "@/components/forms";
import { venueScopeCounts } from "@/lib/venue-change";
import type { BookingView } from "../_data";

/**
 * The foot of the page: delete a live booking (it goes to Archived, so it can be restored), on its own or with the
 * venue's other upcoming bookings like it, e.g. every Friday at 19:00 there. Admins can delete an archived one for good.
 */
export async function ArchiveActions({ booking, isAdmin }: { booking: BookingView; isAdmin: boolean }) {
  if (booking.archivedAt)
    return (
      isAdmin && (
        <ServerForm action={deleteBooking.bind(null, booking.id)}>
          <ConfirmButton message={`Delete ${booking.reference} for good? This removes its payments and check-ins too.`} className="btn btn-danger w-full">
            Delete for good
          </ConfirmButton>
        </ServerForm>
      )
    );
  const c = booking.venue ? await venueScopeCounts(booking) : null;
  const choices = c
    ? ([
        ["WEEKDAY_SLOT", `and every other ${c.weekdayName} at ${c.startTime} there`, c.weekdaySlot],
        ["SLOT", `and every other ${c.startTime} gig there`, c.slot],
        ["WEEKDAY", `and every other ${c.weekdayName} there`, c.weekday],
        ["ALL", "and every other booking there", c.all],
      ] as const)
    : [];
  return (
    <ServerForm action={deleteBookingScope.bind(null, booking.id)} className="card card-pad space-y-3" data-testid="delete-booking">
      <h2 className="section-title">Delete</h2>
      {c && c.all > 0 ? (
        <fieldset className="space-y-2 text-sm">
          <legend className="mb-1 text-ink-500">
            Upcoming bookings at {booking.venue!.name} from {c.fromDate} on. Started, settled and cancelled ones are left alone.
          </legend>
          <label className="flex items-start gap-2">
            <input type="radio" name="scope" value="ONE" defaultChecked className="mt-0.5 h-4 w-4" />
            This booking only
          </label>
          {choices.map(([value, label, n]) => (
            <label key={value} className={`flex items-start gap-2 ${n ? "" : "text-ink-400"}`}>
              <input type="radio" name="scope" value={value} disabled={!n} className="mt-0.5 h-4 w-4" />
              <span>
                This booking {label} <span className="text-ink-500 tabular-nums">({n} more)</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <input type="hidden" name="scope" value="ONE" />
      )}
      <ConfirmButton
        message="Delete the chosen bookings? They leave your lists and calendar and go to Archived, where they can be restored. Acts aren't told."
        className="btn btn-danger w-full"
      >
        Delete
      </ConfirmButton>
      <p className="text-xs text-ink-500">Deleted bookings go to Archived on the Bookings page, so a mistake can be put right with Restore.</p>
    </ServerForm>
  );
}
