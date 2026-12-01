import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActPublicShell } from "@/components/act-public-shell";
import { ActCard } from "@/components/act-showcase";
import { ACT_TYPE_LABELS, ACT_TYPES } from "@/lib/act-profile";
import { actPath, actsPath } from "@/lib/act-showcase";
import { publicActs, publicBusiness } from "@/lib/act-showcase-server";
import { publicLogoUrl } from "@/lib/public-logo";

// Every act a business shows the public (src/lib/act-showcase.ts), to browse before enquiring. No login.

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const settings = await publicBusiness((await params).slug);
  const brand = settings ? settings.agencyName || settings.agency.name : "";
  return { title: { absolute: brand ? `Our acts · ${brand}` : "Our acts" }, robots: { index: false, follow: false } };
}

export default async function PublicActsPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const sp = await searchParams;
  const settings = await publicBusiness(slug);
  if (!settings) notFound();
  const brand = settings.agencyName || settings.agency.name;
  const [logo, acts] = await Promise.all([publicLogoUrl(settings.agencyId, settings.enquiryForm), publicActs(settings.agencyId)]);
  // Filter by type of act, only offering the types there are.
  const types = ACT_TYPES.filter((t) => acts.some((a) => a.actType === t));
  const type = types.find((t) => t === sp.type) ?? null;
  const shown = type ? acts.filter((a) => a.actType === type) : acts;
  const chip = (on: boolean) =>
    `inline-flex min-h-10 items-center rounded-full border px-4 text-sm transition-colors ${on ? "border-ink-950 bg-ink-950 text-white" : "border-ink-200 bg-white text-ink-800 hover:border-ink-400"}`;

  return (
    <ActPublicShell brand={brand} logo={logo} email={settings.agencyEmail}>
      <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[32px] leading-tight font-semibold tracking-[-0.02em] sm:text-[40px]">Our acts</h1>
          <p className="mt-2 max-w-xl text-ink-600">Watch them, see what they play and what they cost, then ask us if they&apos;re free on your date.</p>
        </div>
        {settings.enquiryOn && (
          <Link href={`/enquire/${slug}`} className="btn btn-primary h-12 shrink-0 px-6 text-base">
            Send an enquiry
          </Link>
        )}
      </div>

      {types.length > 1 && (
        <nav aria-label="Type of act" className="mb-6 flex flex-wrap gap-2">
          <Link href={actsPath(slug)} className={chip(!type)} aria-current={!type ? "page" : undefined}>
            All
          </Link>
          {types.map((t) => (
            <Link key={t} href={`${actsPath(slug)}?type=${t}`} className={chip(type === t)} aria-current={type === t ? "page" : undefined}>
              {ACT_TYPE_LABELS[t]}
            </Link>
          ))}
        </nav>
      )}

      {shown.length === 0 ? (
        <div className="card card-pad text-center text-ink-600">
          {acts.length === 0 ? `${brand} hasn't put any acts here yet.` : "No acts of that type at the moment."}
          {settings.enquiryOn && (
            <>
              {" "}
              <Link href={`/enquire/${slug}`} className="link">
                Send us an enquiry
              </Link>{" "}
              and we&apos;ll suggest some.
            </>
          )}
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((a) => (
            <li key={a.id}>
              <ActCard act={a} href={actPath(slug, a.showcaseSlug!)} currency={settings.defaultCurrency} />
            </li>
          ))}
        </ul>
      )}
    </ActPublicShell>
  );
}
