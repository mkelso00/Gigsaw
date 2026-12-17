import type { Metadata } from "next";
import { saveWelcomeTeam } from "@/actions/setup-guide";
import { ActionForm, SubmitButton } from "@/components/forms";
import { prisma } from "@/lib/db";
import { WelcomeShell, loadWelcome } from "../_shell";

export const metadata: Metadata = { title: "Your team" };
export const dynamic = "force-dynamic";

export default async function WelcomeTeam() {
  const { user } = await loadWelcome();
  const agency = await prisma.agency.findUniqueOrThrow({ where: { id: user.agencyId }, select: { includedUsers: true } });
  return (
    <WelcomeShell
      step={2}
      title="Your team"
      subtitle="Anyone else who takes bookings gets their own login. We'll email each of them a link to set their own password. Leave it empty if it's just you."
    >
      <ActionForm action={saveWelcomeTeam} className="space-y-5">
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="grid gap-3 sm:grid-cols-[1fr_1.3fr_auto]">
              <input name={`name${i}`} placeholder="Name" aria-label={`Team member ${i + 1}: name`} className="input" />
              <input name={`email${i}`} type="email" placeholder="Email" aria-label={`Team member ${i + 1}: email`} className="input" />
              <select name={`role${i}`} defaultValue="AGENT" aria-label={`Team member ${i + 1}: role`} className="input">
                <option value="AGENT">Agent</option>
                <option value="ADMIN">Admin</option>
              </select>
            </div>
          ))}
        </div>
        <p className="text-sm text-ink-500">
          Agents make and manage bookings. Admins can also change settings, see the money and add people.
          {agency.includedUsers > 0 && ` Your plan includes ${agency.includedUsers} logins for you and your team.`} You can add more later under Settings,
          Internal users.
        </p>
        <div className="pt-2">
          <SubmitButton className="btn btn-primary h-11 px-6" pendingText="Saving…">
            Finish
          </SubmitButton>
        </div>
      </ActionForm>
    </WelcomeShell>
  );
}
