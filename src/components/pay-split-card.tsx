import { saveActPaySplit, saveGigPaySplit } from "@/actions/pay-split";
import { ActionForm, SubmitButton } from "@/components/forms";
import { PaySplitFields } from "@/components/pay-split-fields";
import { actFeeMinor } from "@/lib/act-invoice-rules";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { leadOf, needsLead, peopleOf, type PayAct } from "@/lib/payee";
import { loadPayActs, loadPayPeople, splitFor } from "@/lib/payee-server";
import { gigSplit, pctInput, pctLabel, type ShareRow } from "@/lib/pay-split";
import { personName } from "@/lib/person-name";

// "How pay is split" on the staff act page, and "Pay split for this gig" on a booking (src/lib/pay-split.ts). Staff
// only: acts only ever see their own share.

/** Who the act's pay goes to when it isn't split, in words. */
function allTo(act: PayAct) {
  const lead = leadOf(act);
  if (lead) return `All to ${personName(lead)}`;
  if (needsLead(act)) return "All to one person (choose who the band's invoices go to)";
  return "All to the act";
}

const shareList = (shares: ShareRow[], nameOf: (id: string) => string) => shares.map((s) => `${nameOf(s.personId)} ${pctLabel(s.bp)}`).join(", ");

/** The act page's card: all to one person (as before), or split by percentage between its people. */
export async function ActPaySplitCard({ artistId, agencyId }: { artistId: string; agencyId: string }) {
  const act = (await loadPayActs(agencyId, [artistId])).get(artistId);
  if (!act) return null;
  const people = peopleOf(act);
  if (people.length < 2 && !act.payShares?.length) return null;
  const shares = act.payShares ?? [];
  const others = await loadPayPeople(
    agencyId,
    shares.map((s) => s.personId).filter((id) => !people.some((p) => p.id === id)),
  );
  const nameOf = (id: string) => {
    const p = people.find((x) => x.id === id) ?? others.get(id);
    return p ? personName(p) : "Someone";
  };
  // A share for someone no longer in the act, say.
  const problem = shares.length ? gigSplit({ actShares: shares, gigShares: [], actPeople: people.map((p) => p.id), lineup: [], nameOf }) : null;
  return (
    <section className="card card-pad" id="pay-split" data-testid="pay-split">
      <h2 className="section-title">How pay is split</h2>
      <p className="mt-1 text-sm" data-testid="pay-split-now">
        {shares.length ? `Split by percentage: ${shareList(shares, nameOf)}` : allTo(act)}
      </p>
      {problem?.kind === "problem" && <p className="mt-2 text-sm font-medium text-amber-700">{problem.reason}</p>}
      <p className="hint">
        {shares.length
          ? "Each person gets their own invoice for their share of every gig, paid into their own account. A stand-in gets the share of the person they replace."
          : "Split it to pay each person their own share of every gig, e.g. 25% each."}{" "}
        Change it for one gig on the booking.
      </p>
      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-medium">Change how pay is split</summary>
        <ActionForm action={saveActPaySplit.bind(null, act.id)} className="mt-3 space-y-3 [&_[role=status]]:w-full">
          <PaySplitFields
            people={people.map((p) => ({ id: p.id, name: personName(p) }))}
            defaults={Object.fromEntries(shares.map((s) => [s.personId, pctInput(s.bp)]))}
            modes={[
              { value: "one", label: allTo(act) },
              { value: "split", label: "Split by percentage" },
            ]}
            defaultMode={shares.length ? "split" : "one"}
          />
          <SubmitButton className="btn btn-sm">Save split</SubmitButton>
        </ActionForm>
      </details>
    </section>
  );
}

/**
 * The booking's card: who's paid what for this gig (the act's split, or the gig's own, with stand-ins taking the share
 * of whoever they replace), and the form to set the gig's own split.
 */
export async function GigPaySplitCard({ bookingId, agencyId }: { bookingId: string; agencyId: string }) {
  const b = await prisma.booking.findFirst({
    where: { id: bookingId, agencyId },
    select: {
      id: true,
      artistId: true,
      currency: true,
      dealType: true,
      feeMinor: true,
      artistFeeMinor: true,
      commissionPct: true,
      vatPct: true,
      bookingFeeMinor: true,
      payShares: { select: { personId: true, bp: true } },
      lineup: { select: { personId: true, change: true } },
    },
  });
  if (!b?.artistId) return null;
  const act = (await loadPayActs(agencyId, [b.artistId])).get(b.artistId);
  if (!act) return null;
  const people = peopleOf(act);
  const actShares = act.payShares ?? [];
  // Nothing to split: one person, no split anywhere and nobody standing in.
  if (people.length < 2 && !actShares.length && !b.payShares.length) return null;
  const outside = [...b.lineup.map((l) => l.personId), ...b.payShares.map((s) => s.personId), ...actShares.map((s) => s.personId)];
  const others = await loadPayPeople(
    agencyId,
    outside.filter((id) => !people.some((p) => p.id === id)),
  );
  const nameOf = (id: string) => {
    const p = people.find((x) => x.id === id) ?? others.get(id);
    return p ? personName(p) : "Someone";
  };
  const fee = actFeeMinor(b);
  const split = splitFor(act, b, fee, others);
  const off = new Set(b.lineup.filter((l) => l.change === "OUT").map((l) => l.personId));
  const playing = [
    ...people.filter((p) => !off.has(p.id)).map((p) => ({ id: p.id, name: personName(p) })),
    ...b.lineup.filter((l) => l.change === "IN").map((l) => ({ id: l.personId, name: nameOf(l.personId), note: "Standing in" })),
  ];
  // The form starts from the gig's own split, else the act's as it works out for this line-up.
  const start: ShareRow[] = b.payShares.length ? b.payShares : split.kind === "split" ? split.shares : actShares;
  const money = (m: number) => formatMoney(m, b.currency);
  return (
    <section className="card card-pad" id="pay-split" data-testid="gig-pay-split">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h2 className="section-title">Pay split for this gig</h2>
        {b.payShares.length > 0 && <span className="text-xs font-medium text-amber-700">Changed for this gig</span>}
      </div>
      <p className="mb-3 text-xs text-ink-500">The act&apos;s usual: {actShares.length ? shareList(actShares, nameOf) : allTo(act)}.</p>
      {split.kind === "none" && <p className="text-sm">{allTo(act)}</p>}
      {split.kind === "problem" && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-testid="split-problem">
          {split.reason} No invoices are made for it until then.
        </p>
      )}
      {split.kind === "split" && (
        <ul className="divide-y divide-ink-100 text-sm" data-testid="split-shares">
          {split.shares.map((s) => (
            <li key={s.personId} className="flex items-baseline justify-between gap-3 py-1.5">
              <span className="min-w-0">
                <span className="font-medium">{nameOf(s.personId)}</span>
                {s.replaces && <span className="block text-xs text-ink-500">Standing in for {nameOf(s.replaces)}</span>}
              </span>
              <span className="shrink-0 tabular-nums">
                {pctLabel(s.bp)}
                {fee > 0 && <span className="ml-2 text-ink-500">{money(s.netMinor)}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-medium">Change the split for this gig</summary>
        <ActionForm action={saveGigPaySplit.bind(null, b.id)} className="mt-3 space-y-3 [&_[role=status]]:w-full">
          <PaySplitFields
            people={playing}
            defaults={Object.fromEntries(start.filter((s) => playing.some((p) => p.id === s.personId)).map((s) => [s.personId, pctInput(s.bp)]))}
            modes={[
              { value: "act", label: `As the act's usual (${actShares.length ? "split" : allTo(act).replace(/^All/, "all")})` },
              { value: "split", label: "Split by percentage for this gig" },
            ]}
            defaultMode={b.payShares.length ? "split" : "act"}
          />
          <SubmitButton className="btn btn-sm">Save split</SubmitButton>
          <p className="text-xs text-ink-500">Each person sees only their own share. Invoices already made are replaced if they&apos;re not paid yet.</p>
        </ActionForm>
      </details>
    </section>
  );
}
