import type { Metadata } from "next";
import { saveWelcomeBusiness } from "@/actions/setup-guide";
import { ActionForm } from "@/components/forms";
import { Field } from "@/components/ui";
import { CURRENCIES, TIMEZONES } from "@/lib/constants";
import { WelcomeButtons, WelcomeShell, loadWelcome } from "./_shell";

export const metadata: Metadata = { title: "Welcome" };
export const dynamic = "force-dynamic";

export default async function WelcomeBusiness() {
  const { user, settings } = await loadWelcome();
  return (
    <WelcomeShell
      step={0}
      title={`Welcome to Gigsaw, ${user.name.split(" ")[0]}`}
      subtitle="Three quick steps and you're ready to take bookings. First, your business: this goes on every email, contract and invoice."
    >
      <ActionForm action={saveWelcomeBusiness} className="space-y-5">
        <Field label="Business name">
          <input name="agencyName" required defaultValue={settings.agencyName} className="input" />
        </Field>
        <Field label="Business email" hint="Customers' and acts' replies to Gigsaw's emails come here">
          <input name="agencyEmail" type="email" required defaultValue={settings.agencyEmail || user.email} className="input" />
        </Field>
        <Field label="Address" hint="Printed on contracts and invoices">
          <textarea name="agencyAddress" rows={3} defaultValue={settings.agencyAddress} className="input" />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Time zone">
            <select name="defaultTimezone" defaultValue={settings.defaultTimezone} className="input">
              {TIMEZONES.map((z) => (
                <option key={z} value={z}>
                  {z.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Currency">
            <select name="defaultCurrency" defaultValue={settings.defaultCurrency} className="input">
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Logo" hint="Optional. A PNG, JPG or GIF under 1 MB, shown at the top of your emails">
          <input name="logo" type="file" accept="image/png,image/jpeg,image/gif" className="input py-2" />
        </Field>
        <WelcomeButtons skipTo="/welcome/bank" />
      </ActionForm>
    </WelcomeShell>
  );
}
