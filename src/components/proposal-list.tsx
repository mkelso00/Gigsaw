import Link from "next/link";
import { formatMoney } from "@/lib/money";
import { proposalRef, proposalTotals, statusLabel, statusStyle, type ProposalLineMoney, type ProposalState } from "@/lib/proposals";
import { formatDate } from "@/lib/time";

// Proposals in a list (the Proposals tab on Enquiries, a customer's page): a status light, what the
// customer pays and what the agency makes, and when it was sent, opened and answered.

export function ProposalStatusBadge({ q, today }: { q: ProposalState; today: string }) {
  return (
    <span className={`badge ${statusStyle(q, today)}`}>
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--dot)]" />
      {statusLabel(q, today)}
    </span>
  );
}

export type ProposalRow = ProposalState & {
  id: string;
  number: string;
  version: number;
  title: string;
  currency: string;
  timezone: string;
  bookingFeeMinor: number;
  sentAt: Date | null;
  viewedAt: Date | null;
  answeredAt: Date | null;
  dealtWithAt?: Date | null;
  createdAt: Date;
  lines: (ProposalLineMoney & { date: string })[];
  contact?: { id: string; name: string } | null;
};

export function ProposalList({ proposals, today, showCustomer = true }: { proposals: ProposalRow[]; today: string; showCustomer?: boolean }) {
  return (
    <ul className="card divide-y divide-ink-100 overflow-hidden">
      {proposals.map((q) => {
        const t = proposalTotals(q.lines, q.bookingFeeMinor);
        const m = (x: number) => formatMoney(x, q.currency);
        const day = (d: Date) => formatDate(d, q.timezone);
        const first = q.lines
          .map((l) => l.date)
          .filter(Boolean)
          .sort()[0];
        const when = [
          q.sentAt ? `Sent ${day(q.sentAt)}` : `Started ${day(q.createdAt)}`,
          q.viewedAt ? `opened ${day(q.viewedAt)}` : "",
          q.answeredAt ? `${q.status === "ACCEPTED" ? "accepted" : "answered"} ${day(q.answeredAt)}` : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <li key={q.id}>
            <Link
              href={`/quotes/${q.id}`}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 transition-colors hover:bg-ink-50 sm:flex-nowrap sm:px-5"
            >
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] tracking-[0.08em] text-ink-500">{proposalRef(q)}</span>
                  <span className="truncate text-sm font-medium text-ink-950">{q.title}</span>
                </span>
                <span className="mt-0.5 block text-xs text-ink-500">
                  {[showCustomer ? q.contact?.name : "", first ? formatDate(new Date(`${first}T12:00:00Z`), "UTC") : "", when].filter(Boolean).join(" · ")}
                </span>
              </span>
              {q.status === "ACCEPTED" && !q.dealtWithAt && !q.supersededById && (
                <span className="badge bg-amber-100 font-semibold text-amber-900" title="Accepted, and nobody has dealt with it yet">
                  New
                </span>
              )}
              <ProposalStatusBadge q={q} today={today} />
              <span className="w-28 text-right text-sm tabular-nums">
                <span className="block font-medium text-ink-950">{m(t.totalMinor)}</span>
                <span className="block text-xs text-ink-500">makes {m(t.agencyMinor)}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export const proposalRowSelect = {
  id: true,
  number: true,
  version: true,
  status: true,
  supersededById: true,
  validUntil: true,
  title: true,
  currency: true,
  timezone: true,
  bookingFeeMinor: true,
  sentAt: true,
  viewedAt: true,
  answeredAt: true,
  dealtWithAt: true,
  createdAt: true,
  enquiryId: true,
  lines: { select: { saleMinor: true, costMinor: true, vatPct: true, date: true }, orderBy: { sort: "asc" } },
  contact: { select: { id: true, name: true } },
} as const;
