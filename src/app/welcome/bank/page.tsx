import type { Metadata } from "next";
import { saveWelcomeBank } from "@/actions/setup-guide";
import { ActionForm } from "@/components/forms";
import { Field } from "@/components/ui";
import { WelcomeButtons, WelcomeShell, loadWelcome } from "../_shell";

export const metadata: Metadata = { title: "Getting paid" };
export const dynamic = "force-dynamic";

export default async function WelcomeBank() {
  const { settings } = await loadWelcome();
  return (
    <WelcomeShell
      step={1}
      title="Getting paid"
      subtitle="The bank account venues and customers pay into. It's shown on your invoices and proposals, with a reference for them to quote."
    >
      <ActionForm action={saveWelcomeBank} className="space-y-5">
        <Field label="Account name">
          <input name="bankAccountName" maxLength={80} defaultValue={settings.bankAccountName || settings.agencyName} className="input" />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Sort code">
            <input name="bankSortCode" inputMode="numeric" defaultValue={settings.bankSortCode} placeholder="12-34-56" className="input" />
          </Field>
          <Field label="Account number">
            <input name="bankAccountNumber" inputMode="numeric" defaultValue={settings.bankAccountNumber} placeholder="12345678" className="input" />
          </Field>
        </div>
        <WelcomeButtons skipTo="/welcome/team" />
      </ActionForm>
    </WelcomeShell>
  );
}
