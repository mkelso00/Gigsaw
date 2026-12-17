import Link from "next/link";

/** Rows per page on long lists (people, companies and customers). */
export const PAGE_SIZE = 100;

/** The page asked for in `?page=`, from 1, never past the last page. */
export function pageFrom(raw: string | undefined, total: number, size = PAGE_SIZE) {
  const last = Math.max(1, Math.ceil(total / size));
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, last) : 1;
}

/**
 * "Showing 101–200 of 1,452" with Previous and Next, for a list split into pages so a business with thousands of
 * records still gets a quick page. `href(n)` makes the link to page n, keeping the list's search and filters.
 */
export function Pager({
  page,
  total,
  href,
  size = PAGE_SIZE,
  noun,
}: {
  page: number;
  total: number;
  href: (n: number) => string;
  size?: number;
  noun: string;
}) {
  if (total <= size) return null;
  const last = Math.ceil(total / size);
  const from = (page - 1) * size + 1;
  const to = Math.min(total, page * size);
  return (
    <nav className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm" aria-label={`Pages of ${noun}`} data-testid="pager">
      <span className="text-ink-500">
        Showing {from.toLocaleString("en-GB")}–{to.toLocaleString("en-GB")} of {total.toLocaleString("en-GB")} {noun}
      </span>
      <span className="flex items-center gap-2">
        {page > 1 ? (
          <Link href={href(page - 1)} className="btn btn-sm" rel="prev">
            ‹ Previous
          </Link>
        ) : (
          <span className="btn btn-sm pointer-events-none opacity-40">‹ Previous</span>
        )}
        <span className="px-1 text-ink-500">
          Page {page} of {last}
        </span>
        {page < last ? (
          <Link href={href(page + 1)} className="btn btn-sm" rel="next">
            Next ›
          </Link>
        ) : (
          <span className="btn btn-sm pointer-events-none opacity-40">Next ›</span>
        )}
      </span>
    </nav>
  );
}
