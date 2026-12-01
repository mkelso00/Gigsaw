import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { saveActShowcase } from "@/actions/act-showcase";
import { CopyField } from "@/components/client-bits";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Field, PageHeader } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { actPath, actsPath, SHOWCASE_LIMITS, SHOWCASE_SELECT, showcaseGaps, showcaseSlugFrom } from "@/lib/act-showcase";
import { getSettings, prisma } from "@/lib/db";
import { appUrl } from "@/lib/messaging";
import { minorToInput } from "@/lib/money";

// Staff edit an act's public page here (src/lib/act-showcase.ts): what couples see at /acts/<business>/<act> and on
// proposals. The main photo, video and set list are the act's profile ones, so they can be changed here too.

export const metadata: Metadata = { title: "Public page" };

export default async function ActShowcasePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  const { id } = await params;
  const [artist, settings] = await Promise.all([
    prisma.artist.findFirst({ where: { id, agencyId: user.agencyId }, select: { ...SHOWCASE_SELECT, archivedAt: true, usualFeeMinor: true } }),
    getSettings(user.agencyId),
  ]);
  if (!artist) notFound();
  const business = settings.enquirySlug;
  const slug = artist.showcaseSlug ?? showcaseSlugFrom(artist.name);
  const url = business ? `${appUrl()}${actPath(business, slug)}` : null;
  const gaps = showcaseGaps(artist);
  const currency = settings.defaultCurrency;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow={
          <Link href={`/artists/${artist.id}`} className="link">
            {artist.name}
          </Link>
        }
        title="Public page"
        subtitle="What couples and customers see: on the act's own page, and with the act on every proposal. Fees, contact details and notes are never shown."
        actions={
          business && artist.showcaseSlug ? (
            <a href={actPath(business, artist.showcaseSlug)} target="_blank" rel="noreferrer" className="btn">
              {artist.showcaseOn ? "View page" : "Preview page"}
            </a>
          ) : undefined
        }
      />

      {!business && (
        <div className="card card-pad border-amber-300 bg-amber-50 text-sm text-amber-950">
          Act pages live at your enquiry form&apos;s address. Choose one in{" "}
          <Link href="/settings/enquiries" className="link">
            Settings → Enquiry form
          </Link>{" "}
          first. You can still fill this in now: it shows on proposals straight away.
        </div>
      )}

      <ActionForm action={saveActShowcase.bind(null, artist.id)} className="space-y-6">
        <section className="card card-pad space-y-4">
          <label className="flex items-start gap-3">
            <input type="checkbox" name="showcaseOn" defaultChecked={artist.showcaseOn} disabled={!!artist.archivedAt} className="mt-1 h-5 w-5" />
            <span>
              <span className="font-medium">Show this act&apos;s page to the public</span>
              <span className="mt-0.5 block text-sm text-ink-500">
                It&apos;s listed on your acts page and linked from your enquiry form. Off: only your team can preview it, though it still shows on
                proposals.
              </span>
            </span>
          </label>
          {url && artist.showcaseSlug && (
            <div>
              <span className="label">Its link</span>
              <CopyField value={url} />
              <p className="hint mt-1">
                Every act with its page on is on{" "}
                <a href={actsPath(business!)} target="_blank" rel="noreferrer" className="link">
                  {`${appUrl()}${actsPath(business!)}`}
                </a>
              </p>
            </div>
          )}
          {gaps.length > 0 && <p className="text-sm text-amber-700">Still to add: {gaps.join(", ")}.</p>}
        </section>

        <section className="card card-pad space-y-4">
          <h2 className="section-title">The basics</h2>
          <Field label="One-line pitch" hint="Under the act's name, e.g. 'Five-piece party band who fill the dance floor'">
            <input name="headline" maxLength={SHOWCASE_LIMITS.headline} defaultValue={artist.headline} className="input" />
          </Field>
          <Field label="About the act" hint="A few short paragraphs: who they are, what a night with them is like, what's included">
            <textarea name="bio" rows={7} maxLength={SHOWCASE_LIMITS.bio} defaultValue={artist.bio} className="input" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Price from"
              hint={
                <>
                  What a customer pays, shown as &quot;From £…&quot;. Blank hides it.
                  {artist.usualFeeMinor != null && " Not the act's usual fee, which stays private."}
                </>
              }
            >
              <input name="priceFrom" inputMode="decimal" defaultValue={minorToInput(artist.priceFromMinor, currency)} placeholder="e.g. 1200" className="input" />
            </Field>
            <Field label="Page address" hint={business ? `${actPath(business, "")}…` : "Made from the act's name if left blank"}>
              <input name="showcaseSlug" defaultValue={artist.showcaseSlug ?? ""} placeholder={showcaseSlugFrom(artist.name)} className="input font-mono text-sm" />
            </Field>
          </div>
        </section>

        <section className="card card-pad space-y-4">
          <h2 className="section-title">Video and photos</h2>
          <Field label="Main video" hint="A YouTube or Vimeo link plays on the page. Other links show as a button.">
            <input name="videoUrl" inputMode="url" defaultValue={artist.videoUrl} placeholder="youtube.com/watch?v=…" className="input" />
          </Field>
          <Field label="More videos" hint={`One link per line, up to ${SHOWCASE_LIMITS.videos}`}>
            <textarea name="moreVideoUrls" rows={2} defaultValue={artist.moreVideoUrls.join("\n")} className="input font-mono text-xs" />
          </Field>
          <Field label="Main photo" hint="A link to the image itself (it should end in .jpg, .png or .webp, or come from Shopify Files or similar)">
            <input name="photoUrl" inputMode="url" defaultValue={artist.photoUrl} className="input" />
          </Field>
          <Field label="More photos" hint={`One link per line, up to ${SHOWCASE_LIMITS.photos}`}>
            <textarea name="galleryUrls" rows={4} defaultValue={artist.galleryUrls.join("\n")} className="input font-mono text-xs" />
          </Field>
        </section>

        <section className="card card-pad space-y-4">
          <h2 className="section-title">Set list</h2>
          <Field
            label="Songs they play"
            hint="One song per line. A line ending in a colon starts a section, e.g. 'First dance favourites:' or 'Party set:'"
          >
            <textarea name="setList" rows={10} defaultValue={artist.setList} className="input" />
          </Field>
        </section>

        <div className="flex justify-end">
          <SubmitButton>Save public page</SubmitButton>
        </div>
      </ActionForm>
    </div>
  );
}
