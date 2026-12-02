import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";

/** The frame round the public act pages: the business's logo or name, a link back to all its acts, and a footer. */
export function ActPublicShell({
  brand,
  logo,
  allActsHref,
  email,
  children,
  bottomPad = false,
}: {
  brand: string;
  logo: string | null;
  allActsHref?: string;
  email?: string;
  children: React.ReactNode;
  /** Room at the foot of the page for the bar stuck to the bottom of a phone screen. */
  bottomPad?: boolean;
}) {
  return (
    <div className={`min-h-screen bg-ink-50 text-ink-950 ${bottomPad ? "pb-24 sm:pb-0" : ""}`}>
      <header className="border-b border-ink-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <BrandMark src={logo} name={brand} className="h-10 max-w-[160px] object-contain" />
          {allActsHref && (
            <Link href={allActsHref} className="text-sm font-medium text-ink-700 hover:text-ink-950">
              All our acts
            </Link>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 sm:py-10">{children}</main>
      <footer className="mx-auto max-w-5xl px-4 pb-10 text-center text-xs text-ink-400">
        {brand}
        {email ? (
          <>
            {" · "}
            <a href={`mailto:${email}`} className="hover:text-ink-600">
              {email}
            </a>
          </>
        ) : null}
      </footer>
    </div>
  );
}
