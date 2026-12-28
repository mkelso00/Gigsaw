import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { saveProposal } from "@/actions/proposals";
import { ProposalEditor } from "@/components/proposal-editor";
import { PageHeader } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { EVENT_TYPES, eventTypeLabel } from "@/lib/constants";
import { contractTemplatesFor } from "@/lib/contract-templates-server";
import { getSettings, prisma } from "@/lib/db";
import { defaultBookingFee, defaultVat, minorToInput } from "@/lib/money";
import { payNoteText } from "@/lib/proposal-pay";
import { canEdit, proposalRef } from "@/lib/proposals";
import { localDateKey } from "@/lib/time";
import { VENUE_ORDER } from "@/lib/venue-order";
import { withNote } from "@/lib/book-signed-up";
import { pickerNotes } from "@/lib/book-signed-up-server";

export const metadata: Metadata = { title: "Edit proposal" };
export const dynamic = "force-dynamic";

export default async function EditProposalPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  const { id } = await params;
  const [q, settings, acts, venues, contractTypes, notes] = await Promise.all([
    prisma.quote.findFirst({ where: { id, agencyId: user.agencyId }, include: { lines: { orderBy: { sort: "asc" } }, contact: { select: { name: true } } } }),
    getSettings(user.agencyId),
    prisma.artist.findMany({ where: { agencyId: user.agencyId, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, genre: true } }),
    prisma.venue.findMany({ where: { agencyId: user.agencyId }, orderBy: VENUE_ORDER, select: { id: true, name: true, city: true } }),
    contractTemplatesFor(user.agencyId),
    pickerNotes(user.agencyId),
  ]);
  if (!q) notFound();
  // Once sent, a proposal is changed by making a new version (from its page).
  if (!canEdit(q)) redirect(`/quotes/${q.id}`);
  const cur = q.currency;
  const input = (minor: number | null) => (minor === null ? "" : minorToInput(minor, cur));
  const fee = defaultBookingFee(settings, { eventType: q.eventType });

  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader
        eyebrow={
          <>
            <Link href={`/quotes/${q.id}`} className="hover:underline">
              Proposal {proposalRef(q)}
            </Link>
            {q.contact ? ` · for ${q.contact.name}` : ""}
          </>
        }
        title={q.version > 1 ? `Edit version ${q.version}` : "Edit proposal"}
        subtitle="Prices and times are what the customer sees. The act's fee and what you make are only ever shown to your team."
      />
      <ProposalEditor
        action={saveProposal.bind(null, q.id)}
        currency={cur}
        defaultDate={q.lines[0]?.date || localDateKey(new Date(), q.timezone)}
        defaultFee={fee ? minorToInput(fee, cur) : ""}
        defaultVat={defaultVat(settings) ? String(defaultVat(settings)) : ""}
        acts={acts.map((a) => ({ id: a.id, name: a.name, detail: withNote(a.genre, notes.get(a.id)) }))}
        venues={venues.map((v) => ({ id: v.id, name: v.name, detail: v.city || undefined }))}
        eventTypes={EVENT_TYPES.map((t) => ({ value: t, label: eventTypeLabel(t) }))}
        contractTypes={contractTypes.map((t) => ({ id: t.id, name: t.name, terms: t.terms }))}
        values={{
          title: q.title,
          eventType: q.eventType,
          bookingFee: q.bookingFeeMinor ? input(q.bookingFeeMinor) : "",
          deposit: q.depositMinor ? input(q.depositMinor) : "",
          depositDue: q.depositDue ?? "",
          validUntil: q.validUntil ?? "",
          tellActs: q.tellActs,
          message: q.message,
          contractTemplateId: q.contractTemplateId ?? "",
          terms: q.terms,
          payOptions: q.payOptions,
          payNote: q.payNote,
        }}
        payNotePlaceholder={payNoteText(settings.payNote, { business: settings.agencyName, cashAddress: settings.cashAddress })}
        lines={q.lines.map((l) => ({
          artistId: l.artistId ?? "",
          description: l.description,
          date: l.date,
          endDate: l.endDate,
          arriveTime: l.arriveTime,
          startTime: l.startTime,
          endTime: l.endTime,
          venueId: l.venueId ?? "",
          place: l.place,
          sale: l.saleMinor ? input(l.saleMinor) : "",
          cost: input(l.costMinor),
          vatPct: l.vatPct ? String(l.vatPct) : "",
        }))}
      />
    </div>
  );
}
