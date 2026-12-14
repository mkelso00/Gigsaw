import type { Metadata } from "next";
import Link from "next/link";
import { MessageList } from "@/components/message-list";
import { SettingsPage } from "@/components/settings-ui";
import { requireAdmin } from "@/lib/auth";
import { getSettings, prisma } from "@/lib/db";
import { MESSAGE_CHANNEL_LABELS, MESSAGE_LOG_PERIODS, messageKindLabel, messageLogQuery, messageLogWhere, readMessageLogFilter } from "@/lib/message-log";

export const metadata: Metadata = { title: "Message log" };
export const dynamic = "force-dynamic";

/** How many messages the page shows at once. The spreadsheet download has them all. */
const SHOWN = 500;

export default async function MessageLog({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireAdmin();
  const sp = await searchParams;
  const f = readMessageLogFilter(sp);
  const open = sp.open === "1";
  const where = messageLogWhere(user.agencyId!, f);
  const [settings, messages, total, kinds] = await Promise.all([
    getSettings(user.agencyId!),
    prisma.message.findMany({ where, orderBy: { createdAt: "desc" }, take: SHOWN }),
    prisma.message.count({ where }),
    prisma.message.findMany({ where: { agencyId: user.agencyId }, distinct: ["kind"], select: { kind: true } }),
  ]);
  const kindOptions = kinds.map((k) => k.kind).sort((a, b) => messageKindLabel(a).localeCompare(messageKindLabel(b)));
  if (f.kind && !kindOptions.includes(f.kind)) kindOptions.push(f.kind);
  const query = messageLogQuery(f);
  const download = `/api/export/messages${query}`;
  const offersLastTwoDays = messageLogQuery({ days: "2", kind: "BOOKING_CHANGE", channel: "", q: "offer" });

  return (
    <SettingsPage title="Message log" back={{ href: "/settings/notifications", label: "Notifications" }}>
      <div className="-mt-5 space-y-2 text-sm text-ink-600">
        <p>
          Every email, text and phone notification Gigsaw has sent for you, newest first, with the full wording. Gigsaw sends from its own email service, so
          these won&apos;t be in your own mailbox&apos;s sent folder: this is the record.
        </p>
        <p>
          Quick look:{" "}
          <Link href={`/settings/notifications/log${offersLastTwoDays}&open=1`} className="font-medium text-ink-950 underline underline-offset-2">
            booking offers sent to acts in the last 2 days
          </Link>
        </p>
      </div>

      <form method="get" className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="message-log-filters">
        <label className="text-sm">
          <span className="mb-1 block text-ink-500">When</span>
          <select name="days" defaultValue={f.days} className="input w-full">
            {MESSAGE_LOG_PERIODS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-ink-500">Type</span>
          <select name="kind" defaultValue={f.kind} className="input w-full">
            <option value="">Every type</option>
            {kindOptions.map((k) => (
              <option key={k} value={k}>
                {messageKindLabel(k)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-ink-500">Sent by</span>
          <select name="channel" defaultValue={f.channel} className="input w-full">
            <option value="">Email, text or phone</option>
            {Object.entries(MESSAGE_CHANNEL_LABELS).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-ink-500">Search</span>
          <input name="q" defaultValue={f.q} placeholder="Act, venue, email or phone" className="input w-full" />
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2 lg:col-span-4">
          <input type="checkbox" name="open" value="1" defaultChecked={open} className="h-5 w-5" />
          Show the full text of every message
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
          <button className="btn btn-primary">Show messages</button>
          <Link href="/settings/notifications/log" className="btn">
            Clear
          </Link>
          <a href={download} className="btn" data-testid="message-log-download">
            Download as a spreadsheet
          </a>
        </div>
      </form>

      <p className="text-sm text-ink-500" data-testid="message-log-count">
        {total === 0
          ? "No messages match."
          : total > SHOWN
            ? `${total} messages match. The newest ${SHOWN} are below; the spreadsheet has all of them.`
            : `${total} message${total === 1 ? "" : "s"} match.`}
      </p>
      {/* The list is its own card. */}
      <MessageList messages={messages} timezone={settings.defaultTimezone} open={open} />
    </SettingsPage>
  );
}
