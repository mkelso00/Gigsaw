// An act's public page for customers ("showcase"): video, photos, a "from" price and the set list, at
// /acts/<enquiry form address>/<act> and on proposals. Pure (no database), so it can be unit tested.
//
// Only what's listed in SHOWCASE_SELECT ever reaches a customer: never the act's fee, contact details,
// bank details or notes. The act's own website and Instagram are left out too, so customers book through the
// business rather than going round it. The act's own join form never sets these fields; only staff do.

import { FormError, str } from "./forms";
import { formatMoney, fromMinor, toMinor } from "./money";

export const SHOWCASE_LIMITS = { headline: 140, bio: 4000, photos: 12, videos: 4, slug: 60 } as const;

/** Every field a customer may see. Anything not here stays private. */
export const SHOWCASE_SELECT = {
  id: true,
  name: true,
  genre: true,
  actType: true,
  town: true,
  photoUrl: true,
  videoUrl: true,
  setList: true,
  showcaseOn: true,
  showcaseSlug: true,
  headline: true,
  bio: true,
  priceFromMinor: true,
  galleryUrls: true,
  moreVideoUrls: true,
} as const;

export type ShowcaseAct = {
  id: string;
  name: string;
  genre: string;
  actType: string;
  town: string;
  photoUrl: string;
  videoUrl: string;
  setList: string;
  showcaseOn: boolean;
  showcaseSlug: string | null;
  headline: string;
  bio: string;
  priceFromMinor: number | null;
  galleryUrls: string[];
  moreVideoUrls: string[];
};

// ---------- Addresses ----------

export const SHOWCASE_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

/** The act's part of the address, from its name: "The Jazz Cats (Trio)" → "the-jazz-cats-trio". */
export function showcaseSlugFrom(name: string) {
  const s = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SHOWCASE_LIMITS.slug)
    .replace(/-+$/, "");
  return s || "act";
}

/** A free address in the agency, given the ones taken: "the-jazz-cats", then "the-jazz-cats-2", … */
export function freeSlug(wanted: string, taken: Iterable<string>) {
  const used = new Set(taken);
  if (!used.has(wanted)) return wanted;
  for (let i = 2; ; i++) {
    const suffix = `-${i}`;
    const s = `${wanted.slice(0, SHOWCASE_LIMITS.slug - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!used.has(s)) return s;
  }
}

export const actsPath = (agencySlug: string) => `/acts/${agencySlug}`;
export const actPath = (agencySlug: string, actSlug: string) => `/acts/${agencySlug}/${actSlug}`;

// ---------- Links ----------

/** A link a browser can show on a secure page: https only (http would be blocked as mixed content). */
export function safeHttpsUrl(s: string) {
  const t = s.trim();
  if (!t || t.length > 1000) return "";
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`);
    if (u.protocol === "http:") u.protocol = "https:";
    return u.protocol === "https:" && u.hostname.includes(".") ? u.toString() : "";
  } catch {
    return "";
  }
}

export type VideoEmbed = { kind: "youtube" | "vimeo"; id: string; embedUrl: string; thumbUrl: string | null };

const YT_ID = /^[\w-]{11}$/;

/**
 * A YouTube or Vimeo link as something the page can play in place: watch?v=, youtu.be/, shorts/, live/ and embed/
 * links, and vimeo.com/123 (with a private link's hash, vimeo.com/123/abc). Anything else: null, shown as a link.
 */
export function videoEmbed(raw: string): VideoEmbed | null {
  const href = safeHttpsUrl(raw);
  if (!href) return null;
  const u = new URL(href);
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  let yt: string | null = null;
  if (host === "youtu.be") yt = parts[0] ?? null;
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (parts[0] === "watch") yt = u.searchParams.get("v");
    else if (["shorts", "embed", "live", "v"].includes(parts[0] ?? "")) yt = parts[1] ?? null;
  }
  if (yt && YT_ID.test(yt)) {
    return {
      kind: "youtube",
      id: yt,
      // The privacy-enhanced player: no YouTube cookies until the customer presses play.
      embedUrl: `https://www.youtube-nocookie.com/embed/${yt}?rel=0`,
      thumbUrl: `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`,
    };
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const ids = host === "player.vimeo.com" ? (parts[0] === "video" ? parts.slice(1) : []) : parts;
    const id = ids[0];
    if (id && /^\d{4,12}$/.test(id)) {
      const hash = host === "player.vimeo.com" ? u.searchParams.get("h") : ids[1];
      const h = hash && /^[0-9a-f]{6,20}$/i.test(hash) ? `?h=${hash}` : "";
      return { kind: "vimeo", id, embedUrl: `https://player.vimeo.com/video/${id}${h}`, thumbUrl: null };
    }
  }
  return null;
}

// ---------- What the page shows ----------

export type SetListSection = { title: string; songs: string[] };

/**
 * The set list as typed, one song per line, tidied for show: bullets and numbers dropped. A line ending with a
 * colon starts a section ("First dance:", "Party set:"). Songs before any heading go in an untitled section.
 */
export function setListSections(text: string): SetListSection[] {
  const out: SetListSection[] = [];
  let current: SetListSection | null = null;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw
      .replace(/^\s*(?:[-*•–]|\d{1,3}[.)])\s*/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!line) continue;
    if (/:$/.test(line) && line.length <= 60) {
      current = { title: line.slice(0, -1).trim(), songs: [] };
      out.push(current);
      continue;
    }
    if (!current) {
      current = { title: "", songs: [] };
      out.push(current);
    }
    current.songs.push(line);
  }
  return out.filter((s) => s.songs.length > 0);
}

export const songCount = (sections: SetListSection[]) => sections.reduce((n, s) => n + s.songs.length, 0);

/** "From £1,200" (pennies only when there are some), or "" with no price. */
export function priceFromText(minor: number | null | undefined, currency = "GBP") {
  if (minor == null || minor <= 0) return "";
  const whole = Number.isInteger(fromMinor(minor, currency));
  const money = whole
    ? new Intl.NumberFormat("en-GB", { style: "currency", currency, maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(fromMinor(minor, currency))
    : formatMoney(minor, currency);
  return `From ${money}`;
}

/** Every photo to show, the main one first, each once, https only. */
export function showcasePhotos(a: Pick<ShowcaseAct, "photoUrl" | "galleryUrls">) {
  const seen = new Set<string>();
  return [a.photoUrl, ...a.galleryUrls].map(safeHttpsUrl).filter((u) => u && !seen.has(u) && seen.add(u));
}

/** Every video, the main one first, each once. Links that can't be played in place are kept as links. */
export function showcaseVideos(a: Pick<ShowcaseAct, "videoUrl" | "moreVideoUrls">) {
  const seen = new Set<string>();
  const out: { href: string; embed: VideoEmbed | null }[] = [];
  for (const raw of [a.videoUrl, ...a.moreVideoUrls]) {
    const href = safeHttpsUrl(raw);
    if (!href) continue;
    const embed = videoEmbed(href);
    const key = embed ? `${embed.kind}:${embed.id}` : href;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ href, embed });
  }
  return out;
}

/** True when there's enough to be worth showing a customer (on a proposal, say): a photo, video, pitch or about. */
export function hasShowcase(a: ShowcaseAct) {
  return !!(a.headline || a.bio || showcasePhotos(a).length || showcaseVideos(a).length || a.setList.trim());
}

/** What's missing before a page looks finished, for staff. */
export function showcaseGaps(a: ShowcaseAct) {
  const gaps: string[] = [];
  if (!showcasePhotos(a).length) gaps.push("a photo");
  if (!showcaseVideos(a).length) gaps.push("a video");
  if (!a.headline) gaps.push("a one-line pitch");
  if (a.priceFromMinor == null) gaps.push("a 'from' price");
  return gaps;
}

// ---------- The staff form ----------

export type ShowcaseInput = {
  showcaseOn: boolean;
  photoUrl: string;
  videoUrl: string;
  setList: string;
  showcaseSlug: string;
  headline: string;
  bio: string;
  priceFromMinor: number | null;
  galleryUrls: string[];
  moreVideoUrls: string[];
};

/** One link per line (or separated by spaces or commas), https, each once, at most `max`. */
export function linkLines(raw: string, max: number, label: string) {
  const out: string[] = [];
  for (const bit of raw.split(/[\s,]+/).filter(Boolean)) {
    const u = safeHttpsUrl(bit);
    if (!u) throw new FormError(`${label}: "${bit.slice(0, 60)}" isn't a web link`);
    if (!out.includes(u)) out.push(u);
  }
  if (out.length > max) throw new FormError(`${label}: up to ${max}, please`);
  return out;
}

/** The "Public page" form on an act. The address is made from the act's name when left blank. */
export function parseShowcase(form: FormData, actName: string, currency = "GBP"): ShowcaseInput {
  const headline = str(form, "headline").replace(/\s+/g, " ");
  if (headline.length > SHOWCASE_LIMITS.headline) throw new FormError(`The one-line pitch is too long: keep it under ${SHOWCASE_LIMITS.headline} characters`);
  const bio = str(form, "bio").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n");
  if (bio.length > SHOWCASE_LIMITS.bio) throw new FormError(`"About the act" is too long: keep it under ${SHOWCASE_LIMITS.bio} characters`);
  let priceFromMinor: number | null = null;
  if (str(form, "priceFrom")) {
    try {
      priceFromMinor = toMinor(str(form, "priceFrom"), currency);
    } catch {
      throw new FormError("Price from: use numbers only, like 1200");
    }
    if (priceFromMinor <= 0) throw new FormError("Price from: leave it blank, or put a price above nothing");
  }
  const one = (key: string, label: string) => {
    const raw = str(form, key);
    const u = safeHttpsUrl(raw);
    if (raw && !u) throw new FormError(`${label}: that isn't a web link`);
    return u;
  };
  const typed = str(form, "showcaseSlug").toLowerCase();
  const slug = typed ? showcaseSlugFrom(typed) : showcaseSlugFrom(actName);
  if (!SHOWCASE_SLUG.test(slug)) throw new FormError("Page address: use letters, numbers and dashes");
  return {
    showcaseOn: str(form, "showcaseOn") === "on",
    // The profile's own main photo, video and set list, edited here too so the page is all in one place.
    photoUrl: one("photoUrl", "Main photo"),
    videoUrl: one("videoUrl", "Main video"),
    setList: str(form, "setList").replace(/\r\n?/g, "\n"),
    showcaseSlug: slug,
    headline,
    bio,
    priceFromMinor,
    galleryUrls: linkLines(str(form, "galleryUrls"), SHOWCASE_LIMITS.photos, "More photos"),
    moreVideoUrls: linkLines(str(form, "moreVideoUrls"), SHOWCASE_LIMITS.videos, "More videos"),
  };
}
