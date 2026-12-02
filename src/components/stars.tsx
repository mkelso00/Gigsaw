import { averageText, MAX_STARS, ratingText, starParts, type RatingSummary } from "@/lib/reviews";

// Star ratings for act reviews (src/lib/reviews.ts). The picker is in stars-picker.tsx (it needs the browser).

const STAR = "M10 1.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L10 14.85 4.75 17.6l1-5.8L1.5 7.7l5.9-.9L10 1.5z";

function Star({ fill, className }: { fill: "full" | "half" | "empty"; className: string }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className={className}>
      {fill === "half" && (
        <defs>
          <clipPath id="star-half">
            <rect x="0" y="0" width="10" height="20" />
          </clipPath>
        </defs>
      )}
      <path d={STAR} className="fill-ink-200" />
      {fill !== "empty" && <path d={STAR} className="fill-amber-400" clipPath={fill === "half" ? "url(#star-half)" : undefined} />}
    </svg>
  );
}

/** Five stars filled to an average (to the nearest half). */
export function Stars({ value, size = "h-4 w-4" }: { value: number; size?: string }) {
  const { full, half, empty } = starParts(value);
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`${averageText(value)} out of ${MAX_STARS} stars`}>
      {Array.from({ length: full }, (_, i) => (
        <Star key={`f${i}`} fill="full" className={size} />
      ))}
      {half > 0 && <Star fill="half" className={size} />}
      {Array.from({ length: empty }, (_, i) => (
        <Star key={`e${i}`} fill="empty" className={size} />
      ))}
    </span>
  );
}

/** Stars plus "4.8 from 12 reviews", for an act's page and its line on a proposal. */
export function RatingLine({ summary, className = "" }: { summary: RatingSummary; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-sm text-ink-600 ${className}`} data-testid="act-rating">
      <Stars value={summary.average} />
      <span>{ratingText(summary)}</span>
    </span>
  );
}
