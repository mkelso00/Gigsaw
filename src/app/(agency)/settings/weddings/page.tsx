import type { Metadata } from "next";
import Link from "next/link";
import { saveSettings } from "@/actions/settings";
import { ActionForm } from "@/components/forms";
import { SettingsCard, SettingsPage, SettingsSection, SettingsToggle } from "@/components/settings-ui";
import { Field } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/lib/db";
import { MAX_EXTRA_FIELDS, parseExtraFields } from "@/lib/event-plan";

export const metadata: Metadata = { title: "Weddings and events" };

export default async function WeddingSettings() {
  const user = await requireAdmin();
  const settings = await getSettings(user.agencyId!);
  return (
    <SettingsPage title="Weddings and events">
      <ActionForm action={saveSettings} saveBar className="space-y-9">
        <SettingsSection title="Automatic emails" description="Sent between 9am and 8pm, each one only once.">
          <SettingsCard>
            <SettingsToggle
              name="eventEmails"
              defaultChecked={settings.eventEmails}
              label="Send automatic wedding and event emails"
              hint={
                <>
                  Once a booking is secured: the planner link and a payment summary 6 months before; the balance reminder 3 months before while money is owed,
                  with a planner reminder if it isn&apos;t filled in; a last call for the running order 4 weeks before; a short &ldquo;we can&apos;t wait&rdquo;
                  and final details to the acts a week before; and a thank-you the day after. The wedding&apos;s lead agent hears at 6 months, 3 months and 4
                  weeks. Each one can be reworded or switched off in Notifications, and turned off for a single event.
                </>
              }
            >
              <div className="grid gap-4 p-5 sm:grid-cols-2">
                <Field label="Review link" hint="After rating the acts, the couple are asked to review you here too, e.g. your Google reviews page" className="sm:col-span-2">
                  <input name="reviewLink" type="url" defaultValue={settings.reviewLink} placeholder="https://" className="input" />
                </Field>
              </div>
            </SettingsToggle>
          </SettingsCard>
        </SettingsSection>

        <SettingsSection
          title="Your own itinerary fields"
          description="Extra boxes on every wedding and event plan, e.g. Ceremony time or Wedding schedule. The couple can fill them in from their planner, you can on the wedding page, and the acts see them before the gig."
        >
          <SettingsCard pad>
            <Field label="One field per line" hint={`Up to ${MAX_EXTRA_FIELDS}. Renaming a field starts it afresh; removing one hides what was filled in.`}>
              <textarea
                name="planExtraFields"
                rows={5}
                defaultValue={parseExtraFields(settings.planExtraFields)
                  .map((f) => f.label)
                  .join("\n")}
                placeholder={"Ceremony time\nWedding schedule\nFirst dance song"}
                className="input"
              />
            </Field>
          </SettingsCard>
        </SettingsSection>

        <SettingsSection title="Booking confirmations" description="When an act's booking becomes Confirmed, the act is always told. Choose who else hears.">
          <SettingsCard pad>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Tell whoever pays" hint="Sent to the booking's customer or company, if they have an email address.">
                <select name="customerConfirmations" defaultValue={settings.customerConfirmations} className="input">
                  <option value="EVENTS">Weddings and private events only</option>
                  <option value="ALL">Every booking, bar venues too</option>
                  <option value="OFF">Never</option>
                </select>
              </Field>
            </div>
          </SettingsCard>
        </SettingsSection>
        <p className="text-sm text-ink-500">
          Change the wording of these emails in{" "}
          <Link href="/settings/notifications/customers" className="link">
            Notifications
          </Link>
          .
        </p>
      </ActionForm>
    </SettingsPage>
  );
}
