"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

// A page can say which menu item it belongs under when its address doesn't (a wedding's gig lives at
// /bookings/<id>, but belongs under Wedding bookings, not Venue bookings). The menu reads it in NavLinks.

type Section = { path: string; href: string } | null;
let current: Section = null;
const listeners = new Set<() => void>();
const set = (s: Section) => {
  current = s;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Render on a page to light up this menu item (e.g. "/events") instead of the one its address matches. */
export function NavSection({ href }: { href: string }) {
  const path = usePathname();
  useEffect(() => {
    set({ path, href });
    return () => set(null);
  }, [path, href]);
  return null;
}

/** The menu item the current page asked for, if it's still on that page. */
export function useNavSection(path: string): string | null {
  const s = useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
  return s && s.path === path ? s.href : null;
}
