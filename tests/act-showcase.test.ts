import { describe, expect, it } from "vitest";
import {
  freeSlug,
  hasShowcase,
  linkLines,
  parseShowcase,
  priceFromText,
  safeHttpsUrl,
  SHOWCASE_SELECT,
  setListSections,
  showcaseGaps,
  showcasePhotos,
  showcaseSlugFrom,
  showcaseVideos,
  songCount,
  videoEmbed,
  type ShowcaseAct,
} from "@/lib/act-showcase";

// Acts' public pages for couples (src/lib/act-showcase.ts): addresses, videos, set lists, the "from" price,
// the staff form, and that nothing private is ever selected for a customer.

const act = (over: Partial<ShowcaseAct> = {}): ShowcaseAct => ({
  id: "a1",
  name: "The Jazz Cats",
  genre: "",
  actType: "",
  town: "",
  photoUrl: "",
  videoUrl: "",
  setList: "",
  showcaseOn: false,
  showcaseSlug: null,
  headline: "",
  bio: "",
  priceFromMinor: null,
  galleryUrls: [],
  moreVideoUrls: [],
  ...over,
});

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe("what customers can see", () => {
  it("never selects the act's fee, contact details, bank details, notes or own links", () => {
    for (const key of [
      "usualFeeMinor",
      "defaultCommission",
      "email",
      "phone",
      "notes",
      "bankAccountName",
      "bankSortCode",
      "bankAccountNumber",
      "niNumber",
      "address",
      "calendarToken",
      "instagram",
      "website",
    ]) {
      expect(SHOWCASE_SELECT).not.toHaveProperty(key);
    }
  });
});

describe("page addresses", () => {
  it("are made from the act's name", () => {
    expect(showcaseSlugFrom("The Jazz Cats (Trio)")).toBe("the-jazz-cats-trio");
    expect(showcaseSlugFrom("Beyoncé & Jay")).toBe("beyonce-and-jay");
    expect(showcaseSlugFrom("!!!")).toBe("act");
    expect(showcaseSlugFrom("x".repeat(100))).toHaveLength(60);
  });

  it("get a number when another act has one", () => {
    expect(freeSlug("jazz", [])).toBe("jazz");
    expect(freeSlug("jazz", ["jazz"])).toBe("jazz-2");
    expect(freeSlug("jazz", ["jazz", "jazz-2"])).toBe("jazz-3");
    expect(freeSlug("x".repeat(60), ["x".repeat(60)])).toBe(`${"x".repeat(58)}-2`);
  });
});

describe("links", () => {
  it("are https, with or without the https:// typed", () => {
    expect(safeHttpsUrl("cdn.shopify.com/a.jpg")).toBe("https://cdn.shopify.com/a.jpg");
    expect(safeHttpsUrl("http://example.com/a.jpg")).toBe("https://example.com/a.jpg");
    expect(safeHttpsUrl("javascript:alert(1)")).toBe("");
    expect(safeHttpsUrl("data:image/png;base64,AAAA")).toBe("");
    expect(safeHttpsUrl("not a link")).toBe("");
    expect(safeHttpsUrl("")).toBe("");
  });

  it("are read one per line, each once, with a clear message for a bad one", () => {
    expect(linkLines("a.com/1.jpg\nhttps://a.com/1.jpg, b.com/2.jpg", 5, "More photos")).toEqual(["https://a.com/1.jpg", "https://b.com/2.jpg"]);
    expect(() => linkLines("hello", 5, "More photos")).toThrow(/isn't a web link/);
    expect(() => linkLines("a.com/1 a.com/2 a.com/3", 2, "More videos")).toThrow(/up to 2/);
  });
});

describe("videos", () => {
  it("play YouTube links in place, from every kind of YouTube link", () => {
    for (const link of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s",
      "youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ?si=abc",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/shorts/dQw4w9WgXcQ",
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
      "https://www.youtube.com/live/dQw4w9WgXcQ",
    ]) {
      expect(videoEmbed(link), link).toEqual({
        kind: "youtube",
        id: "dQw4w9WgXcQ",
        embedUrl: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0",
        thumbUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      });
    }
  });

  it("play Vimeo links in place, private ones with their hash", () => {
    expect(videoEmbed("https://vimeo.com/76979871")?.embedUrl).toBe("https://player.vimeo.com/video/76979871");
    expect(videoEmbed("https://vimeo.com/76979871/abc123def0")?.embedUrl).toBe("https://player.vimeo.com/video/76979871?h=abc123def0");
    expect(videoEmbed("https://player.vimeo.com/video/76979871?h=abc123def0")?.embedUrl).toBe("https://player.vimeo.com/video/76979871?h=abc123def0");
  });

  it("leave anything else as a link", () => {
    expect(videoEmbed("https://www.youtube.com/channel/UC123")).toBeNull();
    expect(videoEmbed("https://www.facebook.com/watch?v=123")).toBeNull();
    expect(videoEmbed("https://vimeo.com/channels/staffpicks")).toBeNull();
    expect(videoEmbed("https://evil.com/watch?v=dQw4w9WgXcQ")).toBeNull();
  });

  it("are listed main one first, each once", () => {
    const v = showcaseVideos(
      act({ videoUrl: "https://youtu.be/dQw4w9WgXcQ", moreVideoUrls: ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://facebook.com/v/1", ""] }),
    );
    expect(v.map((x) => x.href)).toEqual(["https://youtu.be/dQw4w9WgXcQ", "https://facebook.com/v/1"]);
    expect(v[1].embed).toBeNull();
  });
});

describe("photos", () => {
  it("main one first, each once, https only", () => {
    expect(showcasePhotos(act({ photoUrl: "http://a.com/1.jpg", galleryUrls: ["https://a.com/1.jpg", "https://a.com/2.jpg", "javascript:x"] }))).toEqual([
      "https://a.com/1.jpg",
      "https://a.com/2.jpg",
    ]);
  });
});

describe("set lists", () => {
  it("drop bullets and numbers, and start a section at a line ending in a colon", () => {
    const s = setListSections("1. Valerie\n- Superstition\r\n\nFirst dance:\n• Perfect\n2) At Last\nParty set:\n");
    expect(s).toEqual([
      { title: "", songs: ["Valerie", "Superstition"] },
      { title: "First dance", songs: ["Perfect", "At Last"] },
    ]);
    expect(songCount(s)).toBe(4);
  });

  it("keep a long line that ends in a colon as a song", () => {
    const long = `${"a".repeat(70)}:`;
    expect(setListSections(long)).toEqual([{ title: "", songs: [long] }]);
  });
});

describe("the 'from' price", () => {
  it("shows whole pounds without pennies", () => {
    expect(priceFromText(120000)).toBe("From £1,200");
    expect(priceFromText(99950)).toBe("From £999.50");
    expect(priceFromText(150000, "EUR")).toBe("From €1,500");
    expect(priceFromText(null)).toBe("");
    expect(priceFromText(0)).toBe("");
  });
});

describe("what's worth showing", () => {
  it("needs a photo, video, pitch, about or set list", () => {
    expect(hasShowcase(act())).toBe(false);
    expect(hasShowcase(act({ headline: "Party band" }))).toBe(true);
    expect(hasShowcase(act({ setList: "Valerie" }))).toBe(true);
    expect(hasShowcase(act({ photoUrl: "javascript:x" }))).toBe(false);
  });

  it("tells staff what's missing", () => {
    expect(showcaseGaps(act())).toEqual(["a photo", "a video", "a one-line pitch", "a 'from' price"]);
    expect(showcaseGaps(act({ photoUrl: "https://a.com/1.jpg", videoUrl: "https://youtu.be/dQw4w9WgXcQ", headline: "x", priceFromMinor: 1 }))).toEqual([]);
  });
});

describe("the staff form", () => {
  it("reads every field, making the address from the name when blank", () => {
    const d = parseShowcase(
      form({
        showcaseOn: "on",
        headline: "  Five-piece   party band  ",
        bio: "Line one\r\n\n\n\nLine two",
        priceFrom: "1,200",
        photoUrl: "cdn.shopify.com/a.jpg",
        videoUrl: "https://youtu.be/dQw4w9WgXcQ",
        galleryUrls: "a.com/1.jpg\na.com/2.jpg",
        moreVideoUrls: "",
        setList: "Valerie\r\nSuperstition",
      }),
      "The Jazz Cats",
    );
    expect(d).toEqual({
      showcaseOn: true,
      photoUrl: "https://cdn.shopify.com/a.jpg",
      videoUrl: "https://youtu.be/dQw4w9WgXcQ",
      setList: "Valerie\nSuperstition",
      showcaseSlug: "the-jazz-cats",
      headline: "Five-piece party band",
      bio: "Line one\n\nLine two",
      priceFromMinor: 120000,
      galleryUrls: ["https://a.com/1.jpg", "https://a.com/2.jpg"],
      moreVideoUrls: [],
    });
  });

  it("tidies a typed address and leaves the page off unless ticked", () => {
    const d = parseShowcase(form({ showcaseSlug: "Jazz Cats!" }), "The Jazz Cats");
    expect(d.showcaseSlug).toBe("jazz-cats");
    expect(d.showcaseOn).toBe(false);
    expect(d.priceFromMinor).toBeNull();
  });

  it("refuses a bad price, a bad link or too long a pitch", () => {
    expect(() => parseShowcase(form({ priceFrom: "lots" }), "A")).toThrow(/numbers only/);
    expect(() => parseShowcase(form({ priceFrom: "0" }), "A")).toThrow(/above nothing/);
    expect(() => parseShowcase(form({ photoUrl: "my photo" }), "A")).toThrow(/Main photo/);
    expect(() => parseShowcase(form({ headline: "x".repeat(141) }), "A")).toThrow(/too long/);
  });
});
