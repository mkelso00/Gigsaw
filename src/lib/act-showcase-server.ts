import "server-only";
import { Prisma } from "@prisma/client";
import { cache } from "react";
import { prisma } from "./db";
import { SLUG } from "./enquiries";
import { freeSlug, SHOWCASE_SELECT, SHOWCASE_SLUG, type ShowcaseAct, type ShowcaseInput } from "./act-showcase";

// Loading and saving acts' public pages (src/lib/act-showcase.ts). Every read for a customer goes through
// SHOWCASE_SELECT, so nothing private (fees, contact or bank details, notes) can be loaded by mistake.

/**
 * The business behind /acts/<slug>: its enquiry form address, which is its public name in Gigsaw. A suspended
 * business shows nothing. Act pages work whether or not the form itself is switched on.
 */
export const publicBusiness = cache(async (slug: string) => {
  if (!slug || !SLUG.test(slug)) return null;
  const settings = await prisma.settings.findUnique({ where: { enquirySlug: slug }, include: { agency: { select: { name: true, status: true } } } });
  return settings && settings.agency.status === "ACTIVE" ? settings : null;
});

/** Acts a customer can see: switched on, not removed and not demo data. */
const live = (agencyId: string): Prisma.ArtistWhereInput => ({ agencyId, showcaseOn: true, showcaseSlug: { not: null }, archivedAt: null, demo: false });

export async function publicActs(agencyId: string): Promise<ShowcaseAct[]> {
  return prisma.artist.findMany({ where: live(agencyId), select: SHOWCASE_SELECT, orderBy: { name: "asc" }, take: 500 });
}

/**
 * One act's page. Staff of the business (`preview`) also see an act whose page is off, or demo data, so they can
 * check it before switching it on.
 */
export async function publicAct(agencyId: string, actSlug: string, preview = false): Promise<ShowcaseAct | null> {
  if (!SHOWCASE_SLUG.test(actSlug)) return null;
  return prisma.artist.findFirst({
    where: preview ? { agencyId, showcaseSlug: actSlug, archivedAt: null } : { ...live(agencyId), showcaseSlug: actSlug },
    select: SHOWCASE_SELECT,
  });
}

/** Public page addresses by act id, for the acts that have a live page (the enquiry form's "See act" links). */
export async function publicSlugs(agencyId: string, ids?: string[]) {
  const rows = await prisma.artist.findMany({
    where: { ...live(agencyId), ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, showcaseSlug: true },
  });
  return new Map(rows.map((r) => [r.id, r.showcaseSlug!]));
}

/** The acts on a proposal, as the customer may see them. Whether each page is live is in `showcaseOn`. */
export async function showcasesFor(agencyId: string, ids: string[]) {
  if (!ids.length) return new Map<string, ShowcaseAct>();
  const rows = await prisma.artist.findMany({ where: { agencyId, id: { in: ids } }, select: SHOWCASE_SELECT });
  return new Map(rows.map((r) => [r.id, r]));
}

/** Save an act's public page. Its address is kept unique in the business ("-2" added if another act has it). */
export async function saveShowcase(agencyId: string, artistId: string, input: ShowcaseInput) {
  for (let attempt = 0; ; attempt++) {
    const taken = await prisma.artist.findMany({
      where: { agencyId, id: { not: artistId }, showcaseSlug: { startsWith: input.showcaseSlug } },
      select: { showcaseSlug: true },
    });
    const showcaseSlug = freeSlug(input.showcaseSlug, taken.map((t) => t.showcaseSlug!));
    try {
      const r = await prisma.artist.updateMany({ where: { id: artistId, agencyId }, data: { ...input, showcaseSlug } });
      return r.count ? showcaseSlug : null;
    } catch (e) {
      // Someone saved the same address a moment ago: look again.
      if (attempt < 3 && e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue;
      throw e;
    }
  }
}
