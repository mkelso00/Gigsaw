"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { parseShowcase } from "@/lib/act-showcase";
import { saveShowcase } from "@/lib/act-showcase-server";
import { getSettings, logActivity, prisma } from "@/lib/db";
import { FormError, handleForm, type FormState } from "@/lib/forms";

/** Save an act's public page (src/lib/act-showcase.ts). Any member of staff can. */
export async function saveActShowcase(artistId: string, _: FormState, form: FormData): Promise<FormState> {
  return handleForm(async () => {
    const user = await requireStaff();
    const [artist, settings] = await Promise.all([
      prisma.artist.findFirst({ where: { id: artistId, agencyId: user.agencyId }, select: { name: true, showcaseOn: true, archivedAt: true } }),
      getSettings(user.agencyId),
    ]);
    if (!artist) throw new FormError("Act not found");
    const input = parseShowcase(form, artist.name, settings.defaultCurrency);
    if (input.showcaseOn && artist.archivedAt) throw new FormError("This act has been removed. Bring it back before showing its page.");
    const slug = await saveShowcase(user.agencyId, artistId, input);
    if (!slug) throw new FormError("Act not found");
    const turned = input.showcaseOn === artist.showcaseOn ? "" : input.showcaseOn ? " and switched it on" : " and switched it off";
    await logActivity(user, "ARTIST", artistId, `updated the public page${turned}`);
    revalidatePath(`/artists/${artistId}`);
    revalidatePath(`/artists/${artistId}/showcase`);
    const moved = slug !== input.showcaseSlug ? ` Another act already had that address, so this one is "${slug}".` : "";
    return { ok: `Public page saved.${moved}` };
  });
}
