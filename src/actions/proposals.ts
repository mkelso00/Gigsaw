"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireStaff } from "@/lib/auth";
import { queueCalendarSync } from "@/lib/calendar-sync/queue";
import { EVENT_TYPES } from "@/lib/constants";
import { checkSignerName, clientIp, checkSignature } from "@/lib/contract-doc";
import { termsText } from "@/lib/contract-templates";
import { ownContractTemplateId } from "@/lib/contract-templates-server";
import { logActivity, prisma } from "@/lib/db";
import { isRealDate } from "@/lib/enquiries";
import { FormError, confirmed, handleForm, oneOf, str, type FormState } from "@/lib/forms";
import { formatMoney } from "@/lib/money";
import {
  acceptProposal,
  afterAccepted,
  afterDeclined,
  createDraftProposal,
  declineProposal,
  depositLinkFor,
  newProposalVersion,
  ProposalConfirm,
  ProposalError,
  publishProposal,
  sendProposal,
} from "@/lib/proposal-server";
import { parsePayOptions } from "@/lib/proposal-pay";
import { canWithdraw, looksLikeProposalToken, parseAmount, parseProposalLines, proposalRef, proposalTotals } from "@/lib/proposals";
import { localDateKey } from "@/lib/time";
import { log } from "@/server/log";

// Proposals: staff make, change, send and withdraw them; the customer accepts or declines at
// /q/<token> with no login. Every staff lookup includes the agency.

/** Turn a ProposalError (a message meant for the person) into a form message. */
async function proposalForm(fn: () => Promise<FormState | void>): Promise<FormState> {
  return handleForm(async () => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ProposalError) throw new FormError(e.message);
      // Acts who haven't signed up to Gigsaw yet: an admin is asked first (src/lib/book-signed-up.ts).
      if (e instanceof ProposalConfirm) return { confirm: e.confirm };
      throw e;
    }
  });
}

/**
 * "Turn into a proposal" on a lead (or "Make a proposal" on a customer): a draft, filled in from the lead,
 * opened in the editor. The lead counts as dealt with from then on, so it leaves the New tab.
 */
export async function makeProposal(from: "enquiry" | "contact", id: string, _: FormState): Promise<FormState> {
  const user = await requireStaff();
  let proposalId = "";
  const res = await proposalForm(async () => {
    const q = await createDraftProposal(user, from === "enquiry" ? { enquiryId: id } : { contactId: id });
    await logActivity(user, "QUOTE", q.id, `started proposal ${proposalRef(q)}`, q.title);
    if (from === "enquiry")
      await prisma.enquiry.updateMany({
        where: { id, agencyId: user.agencyId, status: { in: ["NEW", "CONTACTED"] } },
        data: { status: "DONE", doneAt: new Date() },
      });
    proposalId = q.id;
  });
  if (res?.error) return res;
  revalidatePath("/", "layout");
  redirect(`/quotes/${proposalId}/edit`);
}

/** Save the draft from the editor. Only a draft can be changed: a sent proposal gets a new version first. */
export async function saveProposal(proposalId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireStaff();
  const res = await proposalForm(async () => {
    const q = await prisma.quote.findFirst({ where: { id: proposalId, agencyId: user.agencyId } });
    if (!q) throw new FormError("Proposal not found");
    if (q.status !== "DRAFT" || q.supersededById) throw new FormError("This proposal has been sent, so it can't be changed. Make a new version instead.");
    const [acts, venues] = await Promise.all([
      prisma.artist.findMany({ where: { agencyId: user.agencyId }, select: { id: true } }),
      prisma.venue.findMany({ where: { agencyId: user.agencyId }, select: { id: true } }),
    ]);
    const lines = parseProposalLines(str(form, "lines"), q.currency, {
      artistIds: new Set(acts.map((a) => a.id)),
      venueIds: new Set(venues.map((v) => v.id)),
    });
    const title = str(form, "title").slice(0, 120);
    if (!title) throw new FormError("Give the proposal a name, like Hannah and Sam's wedding");
    const eventType = oneOf(str(form, "eventType"), EVENT_TYPES, "WEDDING");
    const bookingFeeMinor = parseAmount(str(form, "bookingFee"), q.currency, "booking fee") ?? 0;
    // A wedding's couple choose how to pay the balance, and its deposit is always the business's share plus VAT
    // (src/lib/proposal-pay.ts), so a typed deposit is only for anything else.
    const payOptions = parsePayOptions(form.getAll("payOptions"), eventType);
    const depositMinor = payOptions.length ? 0 : (parseAmount(str(form, "deposit"), q.currency, "deposit") ?? 0);
    const today = localDateKey(new Date(), q.timezone);
    const depositDue = str(form, "depositDue");
    if (depositDue && !isRealDate(depositDue)) throw new FormError("Check the deposit due date");
    const validUntil = str(form, "validUntil");
    if (validUntil && !isRealDate(validUntil)) throw new FormError("Check the valid-until date");
    if (validUntil && validUntil < today) throw new FormError("The valid-until date has already passed");
    // The contract type picked (empty: none). The wording in the Terms box is what the customer reads.
    const contractTemplateId = await ownContractTemplateId(user.agencyId, str(form, "contractTemplateId"));
    const total = proposalTotals(lines, bookingFeeMinor).totalMinor;
    if (depositMinor > total) throw new FormError(`The deposit can't be more than the total (${formatMoney(total, q.currency)})`);

    await prisma.$transaction(async (tx) => {
      // Only while it's still a draft: if it was sent from another tab meanwhile, nothing changes.
      const claimed = await tx.quote.updateMany({
        where: { id: q.id, agencyId: user.agencyId, status: "DRAFT", supersededById: null },
        data: {
          title,
          eventType,
          bookingFeeMinor,
          depositMinor,
          depositDue: (depositMinor > 0 || payOptions.length > 0) && depositDue ? depositDue : null,
          payOptions,
          payNote: str(form, "payNote").slice(0, 2000),
          validUntil: validUntil || null,
          tellActs: form.get("tellActs") === "on",
          message: str(form, "message").slice(0, 3000),
          contractTemplateId,
          terms: termsText(str(form, "terms")).slice(0, 20000),
        },
      });
      if (claimed.count !== 1) throw new FormError("This proposal has just been sent, so it can't be changed. Make a new version instead.");
      await tx.quoteLine.deleteMany({ where: { quoteId: q.id } });
      if (lines.length) await tx.quoteLine.createMany({ data: lines.map((l, i) => ({ ...l, quoteId: q.id, sort: i })) });
    });
    await logActivity(user, "QUOTE", q.id, `saved proposal ${proposalRef(q)}`, title);
  });
  if (res?.error) return res;
  revalidatePath("/", "layout");
  redirect(`/quotes/${proposalId}`);
}

/** Send the proposal (or send the same one again) to the customer by email. */
export async function sendProposalNow(proposalId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireStaff();
  return proposalForm(async () => {
    const r = await sendProposal(user, proposalId, str(form, "to"), { anyway: confirmed(form) });
    await logActivity(
      user,
      "QUOTE",
      proposalId,
      r.resent ? `sent proposal ${proposalRef(r.proposal)} again` : `sent proposal ${proposalRef(r.proposal)}`,
      str(form, "to"),
    );
    revalidatePath("/", "layout");
    return { ok: `Proposal ${r.resent ? "sent again" : "sent"} to ${str(form, "to").toLowerCase()}.` };
  });
}

/** Give the proposal its customer link without emailing it, for staff to send themselves. */
export async function getProposalLink(proposalId: string, _: FormState, form?: FormData): Promise<FormState> {
  const user = await requireStaff();
  return proposalForm(async () => {
    const q = await publishProposal(user, proposalId, { anyway: !!form && confirmed(form) });
    await logActivity(user, "QUOTE", proposalId, `made a link for proposal ${proposalRef(q)}`);
    revalidatePath("/", "layout");
    return { ok: "Your link is ready. Copy it and send it to the customer." };
  });
}

/** Withdraw a proposal that's out with the customer: its link then only says so. */
export async function withdrawProposal(proposalId: string) {
  const user = await requireStaff();
  const q = await prisma.quote.findFirst({ where: { id: proposalId, agencyId: user.agencyId } });
  if (!q || !canWithdraw(q)) return;
  const done = await prisma.quote.updateMany({
    where: { id: q.id, agencyId: user.agencyId, supersededById: null, status: { in: ["SENT", "VIEWED", "EXPIRED"] } },
    data: { status: "WITHDRAWN", withdrawnAt: new Date() },
  });
  if (done.count) await logActivity(user, "QUOTE", q.id, `withdrew proposal ${proposalRef(q)}`, q.title);
  revalidatePath("/", "layout");
}

/** Change a proposal that's been sent, or make a new one after a decline: a new version, opened in the editor. */
/**
 * "Dealt with" on a newly accepted proposal: it stops being flagged as new (menu, dashboard, Accepted tab).
 * `undo` puts the flag back, for one marked by mistake.
 */
export async function markProposalDealtWith(proposalId: string, undo = false) {
  const user = await requireStaff();
  const done = await prisma.quote.updateMany({
    where: { id: proposalId, agencyId: user.agencyId, status: "ACCEPTED", dealtWithAt: undo ? { not: null } : null },
    data: undo ? { dealtWithAt: null, dealtWithById: null } : { dealtWithAt: new Date(), dealtWithById: user.id },
  });
  if (done.count) await logActivity(user, "QUOTE", proposalId, undo ? "marked the accepted proposal as new again" : "dealt with the accepted proposal");
  revalidatePath("/", "layout");
}

export async function newVersion(proposalId: string, _: FormState): Promise<FormState> {
  const user = await requireStaff();
  let nextId = "";
  const res = await proposalForm(async () => {
    const next = await newProposalVersion(user, proposalId);
    await logActivity(user, "QUOTE", next.id, `made version ${next.version} of proposal ${next.number}`, next.title);
    nextId = next.id;
  });
  if (res?.error) return res;
  revalidatePath("/", "layout");
  redirect(`/quotes/${nextId}/edit`);
}

/**
 * Delete a draft. If it was a new version of a sent proposal, the sent one's link works again. If it was the
 * lead's only proposal, the lead goes back to New, as it was before the proposal was made.
 */
export async function deleteDraftProposal(proposalId: string) {
  const user = await requireStaff();
  const q = await prisma.quote.findFirst({
    where: { id: proposalId, agencyId: user.agencyId, status: "DRAFT" },
    include: { supersedes: { select: { id: true } } },
  });
  if (!q) return;
  await prisma.quote.deleteMany({ where: { id: q.id, agencyId: user.agencyId, status: "DRAFT" } });
  await logActivity(user, "QUOTE", q.id, `deleted the draft of proposal ${proposalRef(q)}`, q.title);
  if (q.enquiryId && !(await prisma.quote.count({ where: { enquiryId: q.enquiryId, agencyId: user.agencyId } }))) {
    // Back where it was before the proposal: Contacted if the customer had been contacted, else New.
    const lead = await prisma.enquiry.findFirst({ where: { id: q.enquiryId, agencyId: user.agencyId, status: "DONE" }, select: { contactedAt: true } });
    if (lead)
      await prisma.enquiry.updateMany({
        where: { id: q.enquiryId, agencyId: user.agencyId, status: "DONE" },
        data: { status: lead.contactedAt ? "CONTACTED" : "NEW", doneAt: null },
      });
  }
  revalidatePath("/", "layout");
  redirect(
    q.supersedes ? `/quotes/${q.supersedes.id}` : q.enquiryId ? `/enquiries?view=quotes` : q.contactId ? `/contacts/${q.contactId}` : "/enquiries?view=quotes",
  );
}

// ---------- The customer's answer (public link, no login) ----------

async function answerFrom(form: FormData, field: string) {
  const h = await headers();
  return {
    note: str(form, field).slice(0, 2000),
    ip: clientIp((k) => h.get(k)),
    agent: (h.get("user-agent") ?? "").slice(0, 500),
  };
}

/** The customer accepts: their typed name, a drawn signature, a tick, and an optional message. */
export async function acceptProposalAnswer(token: string, _: FormState, form: FormData): Promise<FormState> {
  if (!looksLikeProposalToken(token)) return { error: "This link isn't valid." };
  const res = await proposalForm(async () => {
    const name = checkSignerName(str(form, "name"));
    if (!name) throw new FormError("Type your full name");
    const signature = checkSignature(str(form, "signature"));
    if (!signature) throw new FormError("Draw your signature in the box");
    if (form.get("agree") !== "on") throw new FormError("Tick the box to say you accept the proposal");
    const done = await acceptProposal(token, { name, signature, payPlan: str(form, "payPlan") || null, ...(await answerFrom(form, "note")) });
    // A second tap (or another device) finds it already accepted: nothing more happens.
    if (!done) return;
    try {
      await depositLinkFor(done.proposalId);
    } catch (e) {
      log.error("Proposal accepted, but the deposit link couldn't be made", { err: e });
    }
    after(() => afterAccepted(done.proposalId));
    queueCalendarSync(done.bookings.map((b) => b.id));
  });
  if (res?.error) return res;
  revalidatePath(`/q/${token}`);
  redirect(`/q/${token}`);
}

/** The customer declines, with a reason if they like. */
export async function declineProposalAnswer(token: string, _: FormState, form: FormData): Promise<FormState> {
  if (!looksLikeProposalToken(token)) return { error: "This link isn't valid." };
  const res = await proposalForm(async () => {
    const done = await declineProposal(token, { name: "", ...(await answerFrom(form, "reason")) });
    if (!done) return;
    const q = await prisma.quote.findUnique({ where: { token }, select: { id: true } });
    if (q) after(() => afterDeclined(q.id));
  });
  if (res?.error) return res;
  revalidatePath(`/q/${token}`);
  redirect(`/q/${token}`);
}
