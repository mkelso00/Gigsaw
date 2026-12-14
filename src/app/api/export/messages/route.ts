import { NextResponse, type NextRequest } from "next/server";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { isLocked, lockedPath } from "@/lib/billing-lock";
import { csvResponse, toCsv } from "@/lib/csv";
import { getSettings, prisma } from "@/lib/db";
import { MESSAGE_CHANNEL_LABELS, messageKindLabel, messageLogWhere, readMessageLogFilter } from "@/lib/message-log";
import { localDateKey, localTime } from "@/lib/time";

/** The most rows one download holds, so a business with years of messages can't make one huge file. */
const MAX_ROWS = 20000;

// The message log (Settings → Notifications → Message log) as a spreadsheet, with the same filters as the page
// (?days=&kind=&channel=&q=), newest first, with each message's full text. Admins only, like the page.
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user || user.role !== "ADMIN" || !user.agencyId || user.agency?.status !== "ACTIVE") {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }
  if (isLocked(user)) redirect(lockedPath(user));
  const settings = await getSettings(user.agencyId);
  const tz = settings.defaultTimezone;
  const f = readMessageLogFilter(req.nextUrl.searchParams);
  const messages = await prisma.message.findMany({
    where: messageLogWhere(user.agencyId, f),
    orderBy: { createdAt: "desc" },
    take: MAX_ROWS,
  });
  const status: Record<string, string> = { SENT: "Sent", FAILED: "Failed", NOT_SENT: "Not sent" };
  const rows = messages.map((m) => [
    localDateKey(m.createdAt, tz),
    localTime(m.createdAt, tz),
    messageKindLabel(m.kind),
    MESSAGE_CHANNEL_LABELS[m.channel] ?? m.channel,
    m.to,
    m.subject,
    m.body,
    status[m.status] ?? m.status,
    m.error,
  ]);
  const name = `messages-${localDateKey(new Date(), tz)}.csv`;
  return csvResponse(name, toCsv(["Date", "Time", "Type", "Sent by", "To", "Subject", "Message", "Status", "Error"], rows));
}
