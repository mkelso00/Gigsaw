import Link from "next/link";
import { setReviewHidden } from "@/actions/reviews";
import { ServerForm } from "@/components/forms";
import { RatingLine, Stars } from "@/components/stars";
import { prisma } from "@/lib/db";
import { canQuote, QUOTE_MIN_STARS, reviewerLine, summarise } from "@/lib/reviews";

/**
 * What customers have said about the act after their weddings and events (src/lib/reviews.ts): the rating, and each
 * review newest first. Staff can hide a comment from proposals; its stars still count.
 */
export async function ActReviewsCard({ artistId, agencyId }: { artistId: string; agencyId: string }) {
  const reviews = await prisma.actReview.findMany({
    where: { artistId, agencyId },
    include: { event: { select: { id: true, name: true, type: true, date: true } } },
    orderBy: { createdAt: "desc" },
  });
  const summary = summarise(reviews.map((r) => r.rating));
  return (
    <section className="card card-pad" aria-label="Reviews" id="reviews" data-testid="act-reviews">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="section-title">Reviews</h2>
        {summary && <RatingLine summary={summary} />}
      </div>
      {!reviews.length ? (
        <p className="mt-2 text-sm text-ink-500">
          None yet. After each wedding or event, the thank-you email asks the customer to rate the acts, and their stars show here and on proposals.
        </p>
      ) : (
        <>
          <p className="mt-1 text-sm text-ink-500">
            Proposals show the rating, and comments of {QUOTE_MIN_STARS} stars or more that the customer said we could share.
          </p>
          <ul className="mt-3 divide-y divide-ink-100">
            {reviews.map((r) => {
              const quotable = canQuote(r);
              return (
                <li key={r.id} className="py-3" data-testid="act-review">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Stars value={r.rating} />
                    <span className="flex flex-wrap gap-1.5">
                      {quotable && <span className="badge bg-emerald-50 text-emerald-800">On proposals</span>}
                      {r.comment && !r.canShare && <span className="badge bg-ink-100 text-ink-700">Not for sharing</span>}
                      {r.comment && r.hiddenAt && <span className="badge bg-amber-50 text-amber-800">Hidden</span>}
                    </span>
                  </div>
                  {r.comment && <p className="mt-1.5 text-sm whitespace-pre-line text-ink-800">{r.comment}</p>}
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-500">
                    <Link href={`/events/${r.event.id}`} className="hover:underline">
                      {reviewerLine({ name: r.name, eventType: r.event.type, eventDate: r.event.date })} · {r.event.name}
                    </Link>
                    {r.comment && r.canShare && r.rating >= QUOTE_MIN_STARS && (
                      <ServerForm action={setReviewHidden.bind(null, r.id, !r.hiddenAt)}>
                        <button className="link text-xs">{r.hiddenAt ? "Show on proposals" : "Hide from proposals"}</button>
                      </ServerForm>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
