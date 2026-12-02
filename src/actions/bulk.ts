"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { applyBulkChange } from "@/lib/bulk";
import { handleForm, int, str, type FormState } from "@/lib/forms";
import { minutesBefore } from "@/lib/time";

const TIME = /^\d{2}:\d{2}$/;

export async function bulkUpdateBookings(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireStaff();
  return handleForm(async () => {
    const ids = form.getAll("ids").filter((v): v is string => typeof v === "string");
    const t = (k: string) => (TIME.test(str(form, k)) ? str(form, k) : undefined);
    const res = await applyBulkChange(user, ids, {
      // A new start with Arrive by left empty: arrival follows, 30 minutes before (as on the booking form).
      times: {
        arrive: t("arriveTime") ?? (t("setStartTime") ? minutesBefore(t("setStartTime")!, 30) : undefined),
        soundcheck: t("soundcheckTime"),
        setStart: t("setStartTime"),
        setEnd: t("setEndTime"),
      },
      shiftMinutes: int(form, "shiftMinutes") ?? undefined,
      fee: str(form, "fee") || undefined,
      cost: str(form, "cost") || undefined,
      // Typed: set it. "Clear the event name" ticked: empty it. Neither: each keeps its own.
      eventName: form.get("clearEventName") ? "" : str(form, "eventName") || undefined,
      // "" keeps each booking's VAT; "0" takes it off.
      vatPct: str(form, "vatPct") === "" ? undefined : Number(str(form, "vatPct")),
      notifyArtists: str(form, "notifyArtists") === "on",
    });
    revalidatePath("/", "layout");
    return {
      ok: `Updated ${res.updated} booking${res.updated === 1 ? "" : "s"}.${form.get("notifyArtists") ? ` ${res.notified} artist message${res.notified === 1 ? "" : "s"} sent about the changes.` : ""}${
        res.mayClash.length ? ` Check ${res.mayClash.join(", ")}: the new times may clash with the artist's other bookings.` : ""
      }${
        res.vatKept.length
          ? ` VAT left as it was on ${res.vatKept.join(", ")}: ${res.vatKept.length === 1 ? "it has" : "they have"} payments logged, so change ${res.vatKept.length === 1 ? "it" : "them"} one by one.`
          : ""
      }`,
    };
  });
}
