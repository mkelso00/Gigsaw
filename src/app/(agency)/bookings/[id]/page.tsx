import Link from "next/link";
import type { Metadata } from "next";
import { PayLinksCard } from "@/components/pay-links-card";
import { cardPaymentsReady } from "@/lib/card-payments";
import { ArrivalPanel } from "@/components/arrival-panel";
import { ContractPanel } from "@/components/contract-panel";
import { requireStaff } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { loadBookingPage } from "./_data";
import { ActivitySection } from "./_sections/activity";
import { ArchiveActions } from "./_sections/archive";
import { CheckInsSection } from "./_sections/check-ins";
import { ChecklistSection } from "./_sections/checklist";
import { DetailsSection, ScheduleSection } from "./_sections/details";
import { BookingBanners, BookingHeader } from "./_sections/header";
import { MoneySection } from "./_sections/money";
import { PaymentsSection } from "./_sections/payments";
import { StatusSection } from "./_sections/status";
import { LineupSection } from "./_sections/lineup";
import { GigPaySplitCard } from "@/components/pay-split-card";
import { NavSection } from "@/components/nav-section";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const user = await requireStaff();
  const b = await prisma.booking.findFirst({ where: { id, agencyId: user.agencyId }, select: { reference: true } });
  return { title: b?.reference ?? "Booking" };
}

export default async function BookingPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  const { id } = await params;
  const { booking, settings, now, zone, activity, asked, askedCounts, contractTarget, contract, contractType, deal, totals, checklist, arrival, client } =
    await loadBookingPage(user.agencyId, id);

  return (
    <div>
      {/* A wedding or event's gig belongs under Wedding bookings in the menu, not Venue bookings. */}
      {booking.eventId && <NavSection href="/events" />}
      <BookingHeader booking={booking} />
      {booking.event && (
        // One act's gig in a wedding or event: the customer, payments, contract and the other acts are on the wedding.
        <div
          className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-pink-200 bg-pink-50 px-4 py-3 text-sm text-pink-950"
          data-testid="part-of-event"
        >
          <span className="min-w-0 flex-1">
            This is one act&apos;s gig in <span className="font-medium">{booking.event.name}</span>. The customer, payments, contract and the other acts are all
            there.
          </span>
          <Link href={`/events/${booking.event.id}#gig-${booking.id}`} className="btn btn-sm btn-primary">
            Back to {booking.event.name}
          </Link>
        </div>
      )}
      <BookingBanners booking={booking} arrival={arrival} />

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <ArrivalPanel booking={booking} arrival={arrival} settings={settings} />
          <CheckInsSection booking={booking} now={now} zone={zone} />
          <ScheduleSection booking={booking} zone={zone} />
          <DetailsSection booking={booking} client={client} />
          <PaymentsSection booking={booking} now={now} />
        </div>

        <div className="space-y-6">
          <StatusSection booking={booking} asked={asked} askedCounts={askedCounts} />

          {booking.artistId && booking.artist && (
            <LineupSection bookingId={booking.id} agencyId={user.agencyId} artistId={booking.artistId} actName={booking.artist.name} />
          )}
          {booking.artistId && <GigPaySplitCard bookingId={booking.id} agencyId={user.agencyId} />}

          {contract && (
            <div id="contract" className="scroll-mt-6">
              <ContractPanel
                kind={contractTarget.kind}
                id={contractTarget.id}
                status={contract}
                timeZone={booking.timezone}
                // The whole wedding's or event's contract goes to its customer; a gig's to the client's lead contact.
                signer={
                  booking.event
                    ? booking.promoter && { name: booking.promoter.name, email: booking.promoter.email }
                    : client.documents.source === "NONE"
                      ? null
                      : { name: client.documents.name, email: client.documents.email }
                }
                previewHref={booking.event ? `/print/events/${booking.event.id}/contract` : `/print/bookings/${booking.id}/contract`}
                partOf={booking.event ? { href: `/events/${booking.event.id}`, name: booking.event.name } : undefined}
                agencySigned={!!settings.signatureImage}
                contractType={booking.event ? null : contractType}
                eventType={booking.eventType}
              />
            </div>
          )}

          <ChecklistSection checklist={checklist} />
          <MoneySection booking={booking} deal={deal} totals={totals} />

          {/* Inside a wedding or event the customer pays for the whole booking at once, from the event's page. */}
          {booking.event && deal.totalDueMinor > 0 && booking.status !== "CANCELLED" && (
            <section className="card card-pad text-sm">
              <h2 className="section-title mb-1">Card payments</h2>
              <p className="text-ink-600">
                The customer pays for the whole of{" "}
                <Link href={`/events/${booking.event.id}#payments`} className="link">
                  {booking.event.name}
                </Link>{" "}
                in one go, so payment links are sent from there.
              </p>
            </section>
          )}
          {!booking.event && deal.totalDueMinor > 0 && booking.status !== "CANCELLED" && !booking.archivedAt && (
            <PayLinksCard
              target="booking"
              id={booking.id}
              gigs={[booking]}
              links={booking.payLinks}
              currency={booking.currency}
              ready={await cardPaymentsReady(user.agency!)}
              isAdmin={user.role === "ADMIN"}
              email={client.documents.email}
              timezone={settings.defaultTimezone}
            />
          )}

          <ActivitySection activity={activity} timeZone={settings.defaultTimezone} />
          <ArchiveActions booking={booking} isAdmin={user.role === "ADMIN"} />
        </div>
      </div>
    </div>
  );
}
