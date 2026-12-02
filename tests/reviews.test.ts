import { describe, expect, it } from "vitest";
import {
  averageText,
  canQuote,
  firstNameOnly,
  isStars,
  ratingText,
  readReviewForm,
  reviewerLine,
  reviewsOpen,
  starParts,
  summarise,
} from "@/lib/reviews";

// Act reviews' rules (src/lib/reviews.ts): reading the customer's form, the rating and who's shown with a comment.

const form = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
};

describe("readReviewForm", () => {
  it("reads stars and comments for the event's acts only, skipping acts left without stars", () => {
    const r = readReviewForm(
      form({ "rating:band": "5", "comment:band": "  Packed dance floor all night  ", "rating:dj": "", "rating:other": "1", name: " Hannah Smith ", canShare: "on" }),
      ["band", "dj", "singer"],
    );
    expect(r).toEqual({ name: "Hannah Smith", canShare: true, entries: [{ artistId: "band", rating: 5, comment: "Packed dance floor all night" }] });
  });

  it("doesn't share unless they ticked it", () => {
    expect(readReviewForm(form({ "rating:band": "4" }), ["band"]).canShare).toBe(false);
  });

  it("needs at least one act rated", () => {
    expect(() => readReviewForm(form({ "rating:band": "" }), ["band", "dj"])).toThrow("Please give at least one act some stars");
    expect(() => readReviewForm(form({}), ["band"])).toThrow("Please choose some stars");
  });

  it("refuses a comment without stars, so words aren't lost", () => {
    expect(() => readReviewForm(form({ "rating:band": "5", "comment:dj": "Lovely" }), ["band", "dj"])).toThrow(/choose some stars/);
  });

  it("refuses stars that aren't 1 to 5", () => {
    for (const bad of ["0", "6", "4.5", "abc"]) {
      expect(() => readReviewForm(form({ [`rating:band`]: bad }), ["band"])).toThrow();
    }
  });

  it("caps long comments and names", () => {
    const r = readReviewForm(form({ "rating:band": "5", "comment:band": "x".repeat(5000), name: "y".repeat(100) }), ["band"]);
    expect(r.entries[0].comment).toHaveLength(2000);
    expect(r.name).toHaveLength(60);
  });
});

describe("the rating", () => {
  it("averages whole stars and counts them", () => {
    expect(summarise([5, 4, 5])).toEqual({ average: 14 / 3, count: 3 });
    expect(summarise([])).toBeNull();
    expect(summarise([7, 0])).toBeNull();
    expect(isStars(3)).toBe(true);
    expect(isStars(3.5)).toBe(false);
  });

  it("reads like ratings elsewhere", () => {
    expect(averageText(5)).toBe("5.0");
    expect(averageText(4.666)).toBe("4.7");
    expect(ratingText({ average: 5, count: 1 })).toBe("5.0 from 1 review");
    expect(ratingText({ average: 4.75, count: 12 })).toBe("4.8 from 12 reviews");
  });

  it("draws full, half and empty stars to the nearest half", () => {
    expect(starParts(5)).toEqual({ full: 5, half: 0, empty: 0 });
    expect(starParts(4.3)).toEqual({ full: 4, half: 1, empty: 0 });
    expect(starParts(4.2)).toEqual({ full: 4, half: 0, empty: 1 });
    expect(starParts(1)).toEqual({ full: 1, half: 0, empty: 4 });
  });
});

describe("showing a comment to other customers", () => {
  const r = { comment: "Brilliant", canShare: true, hiddenAt: null, rating: 5 };
  it("needs their say-so, 4 stars or more, words, and staff not to have hidden it", () => {
    expect(canQuote(r)).toBe(true);
    expect(canQuote({ ...r, canShare: false })).toBe(false);
    expect(canQuote({ ...r, rating: 3 })).toBe(false);
    expect(canQuote({ ...r, comment: "  " })).toBe(false);
    expect(canQuote({ ...r, hiddenAt: new Date() })).toBe(false);
  });

  it("names them by first name only, with the kind of event and the month", () => {
    expect(firstNameOnly("  Hannah  Smith ")).toBe("Hannah");
    expect(reviewerLine({ name: "Hannah Smith", eventType: "WEDDING", eventDate: "2026-06-13" })).toBe("Hannah, wedding, June 2026");
    expect(reviewerLine({ name: "", eventType: "CORPORATE", eventDate: "2026-12-04" })).toBe("Corporate event, December 2026");
    expect(reviewerLine({ name: "Jo", eventType: "OTHER", eventDate: "2026-01-01" })).toBe("Jo, event, January 2026");
  });
});

describe("reviewsOpen", () => {
  it("opens on the day itself", () => {
    expect(reviewsOpen("2026-06-13", "2026-06-12")).toBe(false);
    expect(reviewsOpen("2026-06-13", "2026-06-13")).toBe(true);
    expect(reviewsOpen("2026-06-13", "2026-07-01")).toBe(true);
  });
});
