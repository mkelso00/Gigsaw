import "server-only";
import { prisma } from "@/lib/db";
import { FormError } from "@/lib/forms";

// A business's logo, kept in BrandLogo and shown at the top of its emails. Saved from Settings, Email design and from
// the first-sign-in setup (/welcome).

const MAX_LOGO_BYTES = 1_000_000;

/** What kind of image the bytes really are. Only ones every email app shows: PNG, JPG and GIF. */
function imageKind(bytes: Uint8Array): "image/png" | "image/jpeg" | "image/gif" | null {
  const starts = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x47, 0x49, 0x46, 0x38])) return "image/gif";
  return null;
}

/** Save the logo uploaded in the form's `field`, replacing the old one. False when no file was chosen. */
export async function saveLogoFrom(agencyId: string, form: FormData, field = "logo"): Promise<boolean> {
  const file = form.get(field);
  if (!file || typeof file === "string" || file.size === 0) return false;
  if (file.size > MAX_LOGO_BYTES) throw new FormError("The logo is too big: please use one under 1 MB");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = imageKind(bytes);
  if (!mime) throw new FormError("The logo must be a PNG, JPG or GIF image (email apps don't all show other kinds)");
  await prisma.brandLogo.upsert({
    where: { agencyId },
    create: { agencyId, mime, data: Buffer.from(bytes) },
    update: { mime, data: Buffer.from(bytes) },
  });
  return true;
}
