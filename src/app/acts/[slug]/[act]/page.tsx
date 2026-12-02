import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActPublicShell } from "@/components/act-public-shell";
import { actMetaLine, PriceFrom, ShowcasePhotos, ShowcaseSetList, ShowcaseVideos } from "@/components/act-showcase";
import { actPath, actsPath, priceFromText, showcasePhotos, showcaseVideos, songCount, setListSections } from "@/lib/act-showcase";
import { publicAct, publicBusiness } from "@/lib/act-showcase-server";
import { currentUser } from "@/lib/auth";
import { appUrl } from "@/lib/messaging";
import { publicLogoUrl } from "@/lib/public-logo";

// An act's public page (src/lib/act-showcase.ts): what a couple sees before they enquire. No login. Video, photos,
// the "from" price, about and the set list, with one clear way to enquire. Never shows fees, contacts or notes.
// Staff of the business can preview a page that's switched off.

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string; act: string }> };

async function load(slug: string, actSlug: string) {
  const settings = await publicBusiness(slug);
  if (!settings) return null;
  const me = await currentUser();
  const preview = me?.agencyId === settings.agencyId && (me.role === "ADMIN" || me.role === "AGENT");
  const act = await publicAct(settings.agencyId, actSlug, preview);
  return act ? { settings, act, preview } : null;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug, act: actSlug } = await params;
  const found = await load(slug, actSlug);
  if (!found) return { title: "Not found", robots: { index: false, follow: false } };
  const { settings, act } = found;
  const brand = settings.agencyName || settings.agency.name;
  const price = priceFromText(act.priceFromMinor, settings.defaultCurrency);
  const description = [act.headline || actMetaLine(act), price].filter(Boolean).join(". ");
  const [photo] = showcasePhotos(act);
  const image = photo || showcaseVideos(act).find((v) => v.embed?.thumbUrl)?.embed?.thumbUrl;
  return {
    title: { absolute: `${act.name} · ${brand}` },
    description,
    // Kept out of search engines for now: the business's own website should be what ranks for its acts.
    robots: { index: false, follow: false },
    openGraph: {
      title: `${act.name} · ${brand}`,
      description,
      url: `${appUrl()}${actPath(slug, act.showcaseSlug!)}`,
      type: "profile",
      ...(image ? { images: [{ url: image }] } : {}),
    },
  };
}

export default async function PublicActPage({ params }: Params) {
  const { slug, act: actSlug } = await params;
  const found = await load(slug, actSlug);
  if (!found) notFound();
  const { settings, act, preview } = found;
  const brand = settings.agencyName || settings.agency.name;
  const logo = await publicLogoUrl(settings.agencyId, settings.enquiryForm);
  const currency = settings.defaultCurrency;
  const photos = showcasePhotos(act);
  const videos = showcaseVideos(act);
  const songs = songCount(setListSections(act.setList));
  const meta = actMetaLine(act);
  // One way to get in touch: the enquiry form with this act ticked, or else an email.
  const enquireHref = settings.enquiryOn
    ? `/enquire/${slug}?act=${encodeURIComponent(act.showcaseSlug!)}`
    : settings.agencyEmail
      ? `mailto:${settings.agencyEmail}?subject=${encodeURIComponent(`Enquiry about ${act.name}`)}`
      : null;
  const price = priceFromText(act.priceFromMinor, currency);
  const cta = (className: string) =>
    enquireHref && (
      <a href={enquireHref} className={`btn btn-primary ${className}`} data-testid="act-enquire">
        Check availability
      </a>
    );
  // Video first when there is one: it's what couples decide on. The main photo leads otherwise.
  const hero = videos[0]?.embed ? "video" : photos[0] ? "photo" : null;

  return (
    <ActPublicShell brand={brand} logo={logo} allActsHref={actsPath(slug)} email={settings.agencyEmail} bottomPad={!!enquireHref}>
      {preview && !act.showcaseOn && (
        <div role="status" className="mb-6 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          Preview: only your team can see this. Switch the page on from the act&apos;s Public page in Gigsaw.
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-8">
          <div>
            {meta && <div className="font-mono text-[11px] tracking-[0.12em] text-ink-500 uppercase">{meta}</div>}
            <h1 className="mt-1 text-[32px] leading-tight font-semibold tracking-[-0.02em] sm:text-[40px]">{act.name}</h1>
            {act.headline && <p className="mt-2 text-lg text-ink-700">{act.headline}</p>}
            <PriceFrom act={act} currency={currency} className="mt-3 lg:hidden" />
          </div>

          {hero === "video" && <ShowcaseVideos act={act} max={1} />}
          {hero === "photo" && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photos[0]} alt={act.name} className="aspect-[16/10] w-full rounded-2xl bg-ink-100 object-cover" />
          )}

          {act.bio && (
            <section aria-labelledby="about">
              <h2 id="about" className="text-xl font-semibold tracking-tight">
                About {act.name}
              </h2>
              <div className="mt-3 space-y-3 text-[16px] leading-relaxed whitespace-pre-line text-ink-800">{act.bio}</div>
            </section>
          )}

          {videos.length > (hero === "video" ? 1 : 0) && (
            <section aria-labelledby="videos">
              <h2 id="videos" className="mb-3 text-xl font-semibold tracking-tight">
                {hero === "video" ? "More videos" : "Videos"}
              </h2>
              <ShowcaseVideos act={act} first={hero === "video" ? 1 : 0} />
            </section>
          )}

          {photos.length > (hero === "photo" ? 1 : 0) && (
            <section aria-labelledby="photos">
              <h2 id="photos" className="mb-3 text-xl font-semibold tracking-tight">
                Photos
              </h2>
              <ShowcasePhotos act={act} skipFirst={hero === "photo"} />
            </section>
          )}

          {songs > 0 && (
            <section aria-labelledby="set-list">
              <h2 id="set-list" className="text-xl font-semibold tracking-tight">
                Set list
              </h2>
              <p className="mt-1 mb-4 text-sm text-ink-500">A taste of what they play. Requests are welcome: ask us about your first dance.</p>
              <ShowcaseSetList act={act} />
            </section>
          )}
        </div>

        {/* Beside the page on a wide screen, so the price and the way to enquire are always in view. */}
        <aside className="hidden lg:block">
          <div className="card card-pad sticky top-6 space-y-4">
            <div className="text-lg font-semibold tracking-tight">{act.name}</div>
            {price ? (
              <div>
                <div className="text-2xl font-semibold tracking-tight">{price}</div>
                <p className="mt-1 text-sm text-ink-500">The exact price depends on your date, venue and timings.</p>
              </div>
            ) : (
              <p className="text-sm text-ink-600">Tell us your date and venue and we&apos;ll send you a price.</p>
            )}
            {cta("h-12 w-full text-base")}
            <p className="text-xs text-ink-500">No obligation. We usually reply within a working day.</p>
          </div>
        </aside>
      </div>

      {enquireHref && (
        <>
          <section className="mt-10 rounded-2xl bg-ink-950 px-6 py-8 text-center text-white">
            <h2 className="text-2xl font-semibold tracking-tight">Is {act.name} free on your date?</h2>
            <p className="mx-auto mt-2 max-w-md text-white/75">Tell us about your day and we&apos;ll come back to you with availability and a price.</p>
            <a href={enquireHref} className="btn btn-volt mt-5 h-12 px-8 text-base">
              Check availability
            </a>
          </section>
          {/* Always in reach on a phone. */}
          <div className="fixed inset-x-0 bottom-0 z-10 border-t border-ink-200 bg-white/95 px-4 py-3 backdrop-blur sm:hidden">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{act.name}</div>
                {price && <div className="text-sm text-ink-600">{price}</div>}
              </div>
              {cta("h-11 shrink-0 px-5")}
            </div>
          </div>
        </>
      )}
    </ActPublicShell>
  );
}
