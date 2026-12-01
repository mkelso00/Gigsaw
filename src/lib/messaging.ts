import "server-only";
import { Prisma } from "@prisma/client";
import { env } from "@/server/env";
import { log } from "@/server/log";
import { prisma } from "./db";
import { isTransient, MAX_RETRY_ATTACHMENT_BYTES, NO_RETRY_KINDS, nextRetryAt, PermanentSendError, ProviderError } from "./message-retry";
import { contactLines, readEmailDesign, type EmailLook } from "./email-design";
import { fromWithName, normalisePhone, redactLinks, renderEmail, type EmailContent } from "./message-format";
import { pushTo, type PushPayload } from "./push";

// Sends emails (Resend) and texts (Twilio) when their keys are set in the environment (read in src/server/env.ts),
// and records every message in the Message table either way. With no provider set up,
// messages are kept as NOT_SENT so they can still be read in the Outbox.
//
// An email or text that fails for a reason that may pass (the provider down or busy, a timeout) is kept as
// RETRYING and sent again by the scheduler (runMessageRetries), with backoff, until it goes or gives up
// (src/lib/message-retry.ts). What's needed to send it again is kept only until then, never the provider's keys.
//
//   Email: RESEND_API_KEY, MAIL_FROM (e.g. "Gigsaw <bookings@send.gigsaw.live>")
//   Texts: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (e.g. +447700900000)

export type MessageKind =
  | "PASSWORD_RESET"
  | "WELCOME"
  | "OVERDUE_ALERT"
  | "CLIENT_ARRIVAL"
  | "BOOKING_CHANGE"
  | "REMINDER"
  | "EVENT"
  | "JOIN"
  | "CONTRACT"
  | "PAYMENT"
  | "ENQUIRY"
  | "QUOTE"
  | "AVAILABILITY"
  | "BANK_CHANGE"
  | "PAY_DETAILS"
  | "BILLING"
  | "PAY_RUN"
  | "TEST";

type Base = {
  kind: MessageKind;
  agencyId?: string | null;
  bookingId?: string | null;
  /**
   * Try again later if it fails for a reason that may pass (the default). Pass false where someone is
   * waiting on the answer and told to try again themselves, so it isn't sent twice.
   */
  retry?: boolean;
};

/** What's kept to send a failed email or text again: the provider's request, without its keys. */
type RetryPayload = { channel: "EMAIL"; body: Record<string, unknown> } | { channel: "SMS"; body: Record<string, string> };

export function emailConfigured() {
  return !!env().email;
}

export function smsConfigured() {
  return !!env().sms;
}

/** The public address of this site, for links in emails and texts. */
export function appUrl() {
  return env().appUrl;
}

async function post(url: string, init: RequestInit) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new ProviderError(res.status, `${res.status} ${(await res.text()).slice(0, 300)}`);
  } finally {
    clearTimeout(t);
  }
}

async function record(
  m: Base & {
    channel: "EMAIL" | "SMS" | "PUSH";
    to: string;
    subject?: string;
    body: string;
  },
  send: (() => Promise<void>) | null,
  provider: string,
  retryWith?: RetryPayload | null,
) {
  let status = "NOT_SENT";
  let error = "";
  let nextAttemptAt: Date | null = null;
  if (send) {
    try {
      await send();
      status = "SENT";
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      nextAttemptAt = retryWith && m.retry !== false && !NO_RETRY_KINDS.includes(m.kind) && isTransient(e) ? nextRetryAt(1) : null;
      status = nextAttemptAt ? "RETRYING" : "FAILED";
    }
  }
  await prisma.message.create({
    data: {
      agencyId: m.agencyId ?? null,
      bookingId: m.bookingId ?? null,
      kind: m.kind,
      channel: m.channel,
      to: m.to,
      subject: m.subject ?? "",
      // Secret links are sent in full but never kept: the log only shows which page they open.
      body: redactLinks(m.body),
      status,
      provider: send ? provider : "",
      error: redactLinks(error),
      ...(nextAttemptAt && retryWith ? { nextAttemptAt, retryPayload: retryWith as Prisma.InputJsonValue } : {}),
    },
  });
  return status;
}

export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

/** Message kinds that come from Gigsaw itself rather than from the business. */
const PLATFORM_KINDS: MessageKind[] = ["PASSWORD_RESET", "WELCOME"];

/**
 * The business behind an email: its name to send as, and its look (Settings → Email design). Null for
 * Gigsaw's own emails, which keep the configured sender and Gigsaw's look.
 */
async function sender(agencyId: string | null | undefined, kind: MessageKind): Promise<{ name: string | null; look: EmailLook } | null> {
  if (!agencyId || PLATFORM_KINDS.includes(kind)) return null;
  const s = await prisma.settings
    .findUnique({
      where: { agencyId },
      select: { agencyName: true, agencyEmail: true, emailDesign: true, agency: { select: { name: true, brandLogo: { select: { updatedAt: true } } } } },
    })
    .catch(() => null);
  if (!s) return null;
  const d = readEmailDesign(s.emailDesign);
  const logo = s.agency?.brandLogo;
  return {
    name: s.agencyName || s.agency?.name || null,
    look: {
      header: d.header,
      accent: d.accent,
      logoUrl: logo ? brandLogoUrl(agencyId, logo.updatedAt) : undefined,
      contact: contactLines(d, s.agencyEmail),
    },
  };
}

/** Where a business's email logo is served. The time in it changes with each new logo, so old copies aren't reused. */
export function brandLogoUrl(agencyId: string, updatedAt: Date) {
  return `${appUrl()}/brand/${agencyId}/logo?v=${updatedAt.getTime().toString(36)}`;
}

/** A file sent with an email, e.g. a CSV or a PDF. */
export type EmailAttachment = { filename: string; content: Buffer | Uint8Array | string; contentType?: string };

/**
 * The most an email's attachments may add up to. Resend takes 40 MB per email once encoded (base64 adds a third),
 * so this keeps well inside it.
 */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

const bytesOf = (a: EmailAttachment) => (typeof a.content === "string" ? Buffer.byteLength(a.content) : a.content.byteLength);

/** "act-invoices.pdf (120 KB)": how an attachment is listed in the Outbox, which keeps the names, never the files. */
function attachmentLine(a: EmailAttachment) {
  const kb = Math.max(1, Math.round(bytesOf(a) / 1024));
  return `${a.filename} (${kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`})`;
}

/**
 * Send a branded email. `replyTo` should be a real person or inbox (e.g. the agency's email),
 * so replies don't go to the no-reply sending address. `attachments` go with it as files (up to
 * MAX_ATTACHMENT_BYTES in all; more than that and the email isn't sent, and says why in the Outbox).
 */
export async function sendEmail(
  m: Base & {
    to: string;
    subject: string;
    email: EmailContent;
    replyTo?: string | null;
    attachments?: EmailAttachment[];
  },
) {
  const to = m.to.trim();
  if (!isEmail(to)) return "SKIPPED";
  const attachments = m.attachments ?? [];
  const attachedBytes = attachments.reduce((t, a) => t + bytesOf(a), 0);
  const biz = await sender(m.agencyId, m.kind);
  // The business's own look, unless the caller set one (e.g. the settings preview).
  const { html, text } = renderEmail(biz && !m.email.look ? { ...m.email, look: biz.look } : m.email);
  const replyTo = m.replyTo?.trim();
  const provider = env().email;
  // Customers, acts and staff see the business's own name as the sender. Gigsaw's own account
  // emails (password resets, welcomes) keep the name in MAIL_FROM.
  const from = provider ? fromWithName(provider.from, env().mailFromAddress, biz?.name) : "";
  const tooBig = attachedBytes > MAX_ATTACHMENT_BYTES;
  const request = {
    from,
    to: [to],
    subject: m.subject,
    text,
    html,
    ...(replyTo && isEmail(replyTo) ? { reply_to: replyTo } : {}),
    // Resend takes each file as base64.
    ...(attachments.length
      ? {
          attachments: attachments.map((a) => ({
            filename: a.filename,
            content: Buffer.from(a.content).toString("base64"),
            ...(a.contentType ? { content_type: a.contentType } : {}),
          })),
        }
      : {}),
  };
  const send = provider
    ? async () => {
        if (tooBig) throw new PermanentSendError(`The attachments are too large to email (${attachments.map(attachmentLine).join(", ")}).`);
        await postEmail(provider.apiKey, request);
      }
    : null;
  // The Outbox lists what was attached (names and sizes), so it's clear later what went.
  const body = attachments.length ? `${text}\n\nAttached: ${attachments.map(attachmentLine).join(", ")}` : text;
  // Big attachments aren't kept for a retry: that email is tried once.
  const retryWith: RetryPayload | null = attachedBytes <= MAX_RETRY_ATTACHMENT_BYTES ? { channel: "EMAIL", body: request } : null;
  return record({ ...m, channel: "EMAIL", to, body }, send, "resend", retryWith);
}

export async function sendSms(m: Base & { to: string; text: string }) {
  const to = normalisePhone(m.to);
  if (!to) return "SKIPPED";
  const twilio = env().sms;
  const request = { To: to, From: twilio?.from ?? "", Body: m.text };
  const send = twilio ? () => postSms(twilio, request) : null;
  return record({ ...m, channel: "SMS", to, body: m.text }, send, "twilio", { channel: "SMS", body: request });
}

function postEmail(apiKey: string, request: Record<string, unknown>) {
  return post("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

function postSms(twilio: { accountSid: string; authToken: string }, request: Record<string, string>) {
  return post(`https://api.twilio.com/2010-04-01/Accounts/${twilio.accountSid}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${twilio.accountSid}:${twilio.authToken}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(request).toString(),
  });
}

/** Send one kept message again, with the keys set up now. Throws as the first send did. */
async function resend(payload: RetryPayload) {
  if (payload.channel === "EMAIL") {
    const provider = env().email;
    if (!provider) throw new PermanentSendError("Email is no longer set up, so it can't be sent again.");
    return postEmail(provider.apiKey, payload.body);
  }
  const twilio = env().sms;
  if (!twilio) throw new PermanentSendError("Texts are no longer set up, so it can't be sent again.");
  // Sent from the number set up now, in case it has changed.
  return postSms(twilio, { ...payload.body, From: twilio.from });
}

/** How long a run holds a message it's sending, so another run (or server) doesn't send it at the same time. */
const CLAIM_MS = 10 * 60_000;

/**
 * Send again the failed emails and texts that are due (scheduler, every minute). Each is claimed first, so
 * it's sent once however many runs overlap. Sent: SENT, and what was kept to send it is cleared. Failed
 * again: tried later, or after the last try (or a failure that won't pass) FAILED, and cleared.
 */
export async function runMessageRetries(now = new Date(), limit = 50) {
  const due = await prisma.message.findMany({
    where: { status: "RETRYING", nextAttemptAt: { lte: now } },
    orderBy: { nextAttemptAt: "asc" },
    take: limit,
    select: { id: true, attempts: true, nextAttemptAt: true, retryPayload: true },
  });
  let sent = 0;
  let failed = 0;
  let waiting = 0;
  for (const msg of due) {
    const claimed = await prisma.message.updateMany({
      where: { id: msg.id, status: "RETRYING", nextAttemptAt: msg.nextAttemptAt },
      data: { nextAttemptAt: new Date(now.getTime() + CLAIM_MS) },
    });
    if (!claimed.count) continue;
    const attempts = msg.attempts + 1;
    const done = { retryPayload: Prisma.DbNull, nextAttemptAt: null, attempts };
    try {
      if (!msg.retryPayload) throw new PermanentSendError("Nothing was kept to send it again.");
      await resend(msg.retryPayload as unknown as RetryPayload);
      await prisma.message.update({ where: { id: msg.id }, data: { ...done, status: "SENT", error: "" } });
      sent++;
    } catch (e) {
      const error = redactLinks(e instanceof Error ? e.message : String(e));
      const next = isTransient(e) ? nextRetryAt(attempts, now) : null;
      if (next) {
        await prisma.message.update({ where: { id: msg.id }, data: { attempts, nextAttemptAt: next, error } });
        waiting++;
      } else {
        await prisma.message.update({ where: { id: msg.id }, data: { ...done, status: "FAILED", error } });
        log.warn("Message gave up after retrying", { messageId: msg.id, attempts });
        failed++;
      }
    }
  }
  return { sent, failed, waiting };
}

/**
 * Send a phone notification to every device where this login has turned them on.
 * Each device is logged in the Outbox. Devices that have since turned notifications off are
 * forgotten. Returns how many devices it reached.
 */
export async function sendPush(m: Base & { userId: string; payload: PushPayload; ttlSeconds?: number }) {
  const subs = await prisma.pushSubscription.findMany({
    where: { userId: m.userId },
  });
  let reached = 0;
  for (const sub of subs) {
    let gone = false;
    const status = await record(
      {
        ...m,
        channel: "PUSH",
        to: sub.device || "Phone",
        subject: m.payload.title,
        body: m.payload.body,
      },
      async () => {
        const result = await pushTo(sub, m.payload, m.ttlSeconds);
        gone = result !== "sent";
        if (result === "gone") throw new Error("This device has turned notifications off. It has been removed.");
        if (result === "blocked") throw new Error("This device's address isn't a known push service. It has been removed.");
      },
      "web-push",
    );
    if (gone) await prisma.pushSubscription.deleteMany({ where: { id: sub.id } });
    if (status === "SENT") reached++;
  }
  return reached;
}
