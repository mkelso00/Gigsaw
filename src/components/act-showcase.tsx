import Link from "next/link";
import { ActVideo } from "@/components/act-video";
import { ACT_TYPE_LABELS } from "@/lib/act-profile";
import { priceFromText, setListSections, showcasePhotos, showcaseVideos, songCount, type ShowcaseAct } from "@/lib/act-showcase";

// The pieces of an act's public page (src/lib/act-showcase.ts), shared by the page itself and proposals.
// Only ever given a ShowcaseAct, which has nothing private in it.

/** "Band · Soul and Motown · Manchester" */
export function actMetaLine(a: Pick<ShowcaseAct, "actType" | "genre" | "town">) {
  return [ACT_TYPE_LABELS[a.actType as keyof typeof ACT_TYPE_LABELS], a.genre, a.town].filter(Boolean).join(" · ");
}

export function ShowcaseVideos({ act, first = 0, max = 10 }: { act: ShowcaseAct; first?: number; max?: number }) {
  const videos = showcaseVideos(act).slice(first, first + max);
  if (!videos.length) return null;
  return (
    <div className="space-y-3">
      {videos.map((v, i) =>
        v.embed ? (
          <ActVideo key={v.href} embed={v.embed} title={`${act.name}, video ${first + i + 1}`} />
        ) : (
          <a key={v.href} href={v.href} target="_blank" rel="noreferrer" className="btn w-full">
            Watch {act.name} {videos.length > 1 ? `(video ${first + i + 1})` : ""}
          </a>
        ),
      )}
    </div>
  );
}

/** The photos as a grid: each opens full size. `skipFirst` when the main photo is already shown above. */
export function ShowcasePhotos({ act, skipFirst = false }: { act: ShowcaseAct; skipFirst?: boolean }) {
  const photos = showcasePhotos(act).slice(skipFirst ? 1 : 0);
  if (!photos.length) return null;
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {photos.map((src, i) => (
        <li key={src}>
          <a href={src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl bg-ink-100 focus-visible:ring-4 focus-visible:ring-volt-300 focus-visible:outline-none">
            {/* Photos are links to anywhere (Shopify Files, the act's site): a plain img. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={`${act.name}, photo ${i + 1}`} loading="lazy" className="aspect-[4/3] w-full object-cover transition-transform hover:scale-[1.02]" />
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The set list in columns. A long one is folded after the first songs, so the page doesn't go on for ever. */
export function ShowcaseSetList({ act, open = false }: { act: ShowcaseAct; open?: boolean }) {
  const sections = setListSections(act.setList);
  const count = songCount(sections);
  if (!count) return null;
  const body = (
    <div className="space-y-5">
      {sections.map((s, i) => (
        <div key={`${s.title}-${i}`}>
          {s.title && <h3 className="mb-2 font-mono text-[11px] tracking-[0.12em] text-ink-500 uppercase">{s.title}</h3>}
          <ul className="columns-1 gap-6 text-[15px] text-ink-800 sm:columns-2">
            {s.songs.map((song, j) => (
              <li key={`${song}-${j}`} className="break-inside-avoid py-1">
                {song}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
  if (open || count <= 16) return body;
  return (
    <details className="group">
      <summary className="btn w-full cursor-pointer list-none sm:w-auto">
        <span className="group-open:hidden">See all {count} songs</span>
        <span className="hidden group-open:inline">Hide the set list</span>
      </summary>
      <div className="mt-4">{body}</div>
    </details>
  );
}

/** "From £1,200", as a small pill. */
export function PriceFrom({ act, currency, className = "" }: { act: ShowcaseAct; currency: string; className?: string }) {
  const text = priceFromText(act.priceFromMinor, currency);
  if (!text) return null;
  return <span className={`inline-flex items-center rounded-full bg-volt-100 px-3 py-1 text-sm font-semibold text-volt-700 ${className}`}>{text}</span>;
}

/** An act on the "Our acts" page. */
export function ActCard({ act, href, currency }: { act: ShowcaseAct; href: string; currency: string }) {
  const [photo] = showcasePhotos(act);
  const thumb = photo || showcaseVideos(act).find((v) => v.embed?.thumbUrl)?.embed?.thumbUrl || "";
  return (
    <Link
      href={href}
      className="group block overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-[0_1px_2px_rgba(13,13,12,0.04)] transition-shadow hover:shadow-md focus-visible:ring-4 focus-visible:ring-volt-300 focus-visible:outline-none"
    >
      <div className="aspect-[4/3] w-full overflow-hidden bg-ink-100">
        {thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumb} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
        ) : (
          <div className="flex h-full items-center justify-center text-3xl font-semibold text-ink-300" aria-hidden>
            {act.name.slice(0, 1)}
          </div>
        )}
      </div>
      <div className="p-4">
        <div className="text-lg leading-snug font-semibold tracking-tight">{act.name}</div>
        {actMetaLine(act) && <div className="mt-0.5 text-sm text-ink-500">{actMetaLine(act)}</div>}
        {act.headline && <p className="mt-2 line-clamp-2 text-sm text-ink-700">{act.headline}</p>}
        <PriceFrom act={act} currency={currency} className="mt-3" />
      </div>
    </Link>
  );
}
