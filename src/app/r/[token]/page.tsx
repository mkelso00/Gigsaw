import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { submitReviews } from "@/actions/reviews";
import { BrandMark } from "@/components/brand-mark";
import { ActionForm, SubmitButton } from "@/components/forms";
import { StarPicker } from "@/components/stars-picker";
import { prisma } from "@/lib/db";
import { publicLogoUrl } from "@/lib/public-logo";
import { firstNameOnly, MAX_COMMENT, reviewsOpen } from "@/lib/reviews";
import { actsToReview, looksLikeReviewToken } from "@/lib/reviews-server";
import { localDateKey } from "@/lib/time";

// The customer's review page: a private link (no login) from the thank-you email after their wedding or event.
// They give each act from one to five stars and, if they like, a few words, and say whether we can share them
// with future customers. Coming back to the link shows what they said, to change. Once they've rated, the
// business's own review link (e.g. Google, Settings > Weddings) is offered as well.

export const metadata: Metadata = { title: "Rate your day", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function ReviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!looksLikeReviewToken(token)) notFound();
  const e = await prisma.event.findUnique({
    where: { reviewToken: token },
    include: { agency: { include: { settings: true } }, customer: { select: { name: true } }, reviews: true },
  });
  if (!e || e.status !== "ACTIVE" || e.agency.status !== "ACTIVE") notFound();
  const settings = e.agency.settings;
  const brand = settings?.agencyName || e.agency.name;
  const logo = await publicLogoUrl(e.agencyId, settings?.enquiryForm);
  const wedding = e.type === "WEDDING";
  const others = wedding ? "couples" : "customers";
  const acts = await actsToReview(e.id);
  const mine = new Map(e.reviews.map((r) => [r.artistId, r]));
  const done = e.reviews.length > 0;
  const last = [...e.reviews].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
  const first = firstNameOnly(e.customer?.name ?? "");
  const googleLink = (settings?.reviewLink ?? "").trim();
  const open = reviewsOpen(e.date, localDateKey(new Date(), e.timezone));

  return (
    <div className="min-h-screen bg-ink-50 px-4 py-8 text-ink-950 sm:py-12">
      <div className="mx-auto max-w-xl">
        <header className="mb-6 flex items-center gap-3">
          <BrandMark src={logo} name={brand} />
        </header>

        <div className="mb-6">
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight">{done ? "Thank you!" : wedding ? "How was your wedding?" : "How was your day?"}</h1>
          <p className="mt-1 text-ink-600">{e.name}</p>
        </div>

        {!open ? (
          <section className="card card-pad">
            <p className="text-ink-700">You can rate the acts once the day has been. We&apos;ll email you a link afterwards.</p>
          </section>
        ) : !acts.length ? (
          <section className="card card-pad">
            <p className="text-ink-700">There aren&apos;t any acts to rate on this booking.</p>
            {googleLink && <GoogleAsk brand={brand} link={googleLink} />}
          </section>
        ) : (
          <>
            {done && (
              <div role="status" className="mb-6 rounded-2xl border border-emerald-300 bg-emerald-50 px-5 py-4 text-emerald-950" data-testid="review-thanks">
                <div className="font-semibold">We&apos;ve got your review</div>
                <p className="mt-1 text-sm">It means a lot to us and to the acts. You can change it below at any time.</p>
                {googleLink && <GoogleAsk brand={brand} link={googleLink} />}
              </div>
            )}

            <ActionForm action={submitReviews.bind(null, token)} className="space-y-4">
              {!done && (
                <section className="card card-pad text-[15px] text-ink-800">
                  <p>
                    {first ? `Hi ${first}, we` : "We"} hope you had a brilliant time. We&apos;d love to know how {acts.length === 1 ? acts[0].name : "the acts"}{" "}
                    did. It takes a minute, and it really helps other {others} choose.
                  </p>
                </section>
              )}

              {acts.map((a) => {
                const r = mine.get(a.id);
                return (
                  <section key={a.id} className="card card-pad" data-testid="review-act">
                    <div className="flex items-center gap-3">
                      {a.photoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={a.photoUrl} alt="" className="h-12 w-12 rounded-full object-cover" />
                      ) : (
                        <span className="flex h-12 w-12 items-center justify-center rounded-full text-sm font-bold text-white" style={{ backgroundColor: a.colour }}>
                          {a.name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <h2 className="text-lg font-semibold tracking-tight">{a.name}</h2>
                    </div>
                    <StarPicker name={`rating:${a.id}`} label={`Your stars for ${a.name}`} defaultValue={r?.rating ?? 0} />
                    <label className="mt-3 block">
                      <span className="label">A few words (optional)</span>
                      <textarea
                        name={`comment:${a.id}`}
                        rows={3}
                        maxLength={MAX_COMMENT}
                        defaultValue={r?.comment ?? ""}
                        placeholder={wedding ? "The first dance, the dance floor, how they were on the day…" : "What stood out, how they were on the day…"}
                        className="input text-base"
                      />
                    </label>
                  </section>
                );
              })}

              <section className="card card-pad">
                <label className="block">
                  <span className="label">Your first name</span>
                  <input name="name" maxLength={60} autoComplete="given-name" defaultValue={last?.name ?? first} className="input h-12 text-base" />
                </label>
                <label className="mt-4 flex items-start gap-3">
                  <input type="checkbox" name="canShare" defaultChecked={last?.canShare ?? false} className="mt-1 h-5 w-5" />
                  <span className="text-sm text-ink-700">
                    You can show my comments, with my first name, to future {others} considering {acts.length === 1 ? "this act" : "these acts"}.
                    <span className="block text-ink-500">Your stars count towards their rating either way.</span>
                  </span>
                </label>
                <SubmitButton className="btn btn-primary mt-5 h-12 w-full text-base" pendingText="Sending…">
                  {done ? "Update my review" : "Send my review"}
                </SubmitButton>
              </section>
            </ActionForm>
          </>
        )}

        <p className="mt-8 text-center text-xs text-ink-400">This page is private to you. Anything else? Just reply to our email.</p>
      </div>
    </div>
  );
}

/** The business's own review page (Google, say), offered to everyone who rates, whatever their stars. */
function GoogleAsk({ brand, link }: { brand: string; link: string }) {
  return (
    <div className="mt-4 rounded-xl bg-white px-4 py-3 text-ink-800" data-testid="review-link">
      <p className="text-sm">One more favour? A review for {brand} helps others find us.</p>
      <a href={link} target="_blank" rel="noopener noreferrer" className="btn btn-primary mt-3 h-11 w-full">
        Review {brand}
      </a>
    </div>
  );
}
