// Act reviews: after a wedding or event, the thank-you email links the customer to a private page where they give
// each act from one to five stars and, if they like, a few words (ActReview). The stars make up the act's rating on
// its page and on proposals. A comment is shown to future customers only when the customer said we could share it
// and staff haven't hidden it.
//
// This file has no database or server code, so pages and unit tests can use it. The server side is
// src/lib/reviews-server.ts, and the customer's form is saved by src/actions/reviews.ts.

import { FormError } from "./forms";

export const MAX_STARS = 5;
export const MAX_COMMENT = 2000;
/** The fewest stars a comment needs before it's offered on proposals: proposals are a sales page. */
export const QUOTE_MIN_STARS = 4;

export type RatingSummary = { average: number; count: number };

/** The average and number of ratings, or null when there are none. */
export function summarise(ratings: number[]): RatingSummary | null {
  const ok = ratings.filter(isStars);
  if (!ok.length) return null;
  return { average: ok.reduce((t, r) => t + r, 0) / ok.length, count: ok.length };
}

/** Whole stars from 1 to 5. */
export function isStars(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_STARS;
}

/** "4.8", always one decimal place, so 5 reads "5.0" like everywhere else people see ratings. */
export function averageText(average: number) {
  return (Math.round(average * 10) / 10).toFixed(1);
}

/** "4.8 from 12 reviews", "5.0 from 1 review". */
export function ratingText(s: RatingSummary) {
  return `${averageText(s.average)} from ${s.count} review${s.count === 1 ? "" : "s"}`;
}

/** The stars to draw for an average: full, half and empty, adding up to five. Halves round to the nearest half. */
export function starParts(average: number) {
  const halves = Math.round(Math.min(MAX_STARS, Math.max(0, average)) * 2);
  const full = Math.floor(halves / 2);
  const half = halves % 2;
  return { full, half, empty: MAX_STARS - full - half };
}

export type ReviewEntry = { artistId: string; rating: number; comment: string };
export type ReviewForm = { name: string; canShare: boolean; entries: ReviewEntry[] };

/**
 * Read the customer's review form: `rating:<artistId>` (1 to 5) and `comment:<artistId>` for each act on their
 * event, their first name and whether we can share their words. Acts left without stars are skipped, so a couple
 * can rate just the band. Fields for acts that aren't on the event are ignored.
 */
export function readReviewForm(form: FormData, artistIds: string[]): ReviewForm {
  const entries: ReviewEntry[] = [];
  for (const artistId of artistIds) {
    const raw = form.get(`rating:${artistId}`);
    const rating = typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
    const comment = clean(form.get(`comment:${artistId}`)).slice(0, MAX_COMMENT);
    if (!isStars(rating)) {
      if (comment) throw new FormError("Please choose some stars for each act you've written about");
      continue;
    }
    entries.push({ artistId, rating, comment });
  }
  if (!entries.length) throw new FormError(artistIds.length > 1 ? "Please give at least one act some stars" : "Please choose some stars");
  return { name: clean(form.get("name")).slice(0, 60), canShare: form.get("canShare") === "on", entries };
}

const clean = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.trim().replace(/\r\n/g, "\n") : "");

/** The first name a comment is shown with: never a surname, as proposals go to strangers. */
export function firstNameOnly(name: string) {
  return name.trim().split(/\s+/)[0] ?? "";
}

const TYPE_WORDS: Record<string, string> = { WEDDING: "Wedding", CORPORATE: "Corporate event", PRIVATE_PARTY: "Private party" };

/** Who wrote a comment, as shown beside it: "Hannah, wedding, June 2026". */
export function reviewerLine(r: { name: string; eventType: string; eventDate: string }) {
  const kind = TYPE_WORDS[r.eventType] ?? "Event";
  const month = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${r.eventDate}T12:00:00Z`));
  const who = firstNameOnly(r.name);
  return who ? `${who}, ${kind.toLowerCase()}, ${month}` : `${kind}, ${month}`;
}

/** Whether a review's comment can be shown to other customers. */
export function canQuote(r: { comment: string; canShare: boolean; hiddenAt: Date | null; rating: number }) {
  return !!r.comment.trim() && r.canShare && !r.hiddenAt && r.rating >= QUOTE_MIN_STARS;
}

/** The review page opens from the day of the event (in its own time zone). */
export function reviewsOpen(eventDate: string, today: string) {
  return eventDate <= today;
}
