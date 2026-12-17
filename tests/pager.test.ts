import { describe, expect, it } from "vitest";
import { pageFrom } from "@/components/pager";

describe("pageFrom", () => {
  it("reads ?page= from 1, and never past the last page", () => {
    expect(pageFrom(undefined, 250)).toBe(1);
    expect(pageFrom("2", 250)).toBe(2);
    expect(pageFrom("3", 250)).toBe(3);
    expect(pageFrom("9", 250)).toBe(3);
    expect(pageFrom("0", 250)).toBe(1);
    expect(pageFrom("-4", 250)).toBe(1);
    expect(pageFrom("abc", 250)).toBe(1);
    expect(pageFrom("2", 0)).toBe(1);
  });
});
