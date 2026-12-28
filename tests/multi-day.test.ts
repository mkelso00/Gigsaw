import { describe, expect, it } from "vitest";
import { describeChanges } from "@/lib/changes";
import { dayCount, daysOf, daysText, gigDate, onDays, readLastDay } from "@/lib/multi-day";
import { lineDays, parseProposalLines } from "@/lib/proposals";
import { buildSchedule } from "@/lib/schedule";
import { checkTimeOffRange, offOn, timeOffText } from "@/lib/time-off";

// Bookings, proposal lines and events over several days, and the team's time off.

describe("readLastDay", () => {
  it("is null for one day: blank, or the same as the first day", () => {
    expect(readLastDay("2027-07-03", "")).toBeNull();
    expect(readLastDay("2027-07-03", "2027-07-03")).toBeNull();
  });
  it("keeps a later day, and refuses an earlier one, a bad one or more than 31 days", () => {
    expect(readLastDay("2027-07-03", "2027-07-04")).toBe("2027-07-04");
    expect(() => readLastDay("2027-07-03", "2027-07-02")).toThrow("can't be before");
    expect(() => readLastDay("2027-07-03", "tomorrow")).toThrow("Check the last day");
    expect(readLastDay("2027-07-01", "2027-07-31")).toBe("2027-07-31");
    expect(() => readLastDay("2027-07-01", "2027-08-01")).toThrow("up to 31 days");
  });
});

describe("days of something over several days", () => {
  it("lists every day, both ends included, across a month end", () => {
    expect(daysOf("2027-07-31", "2027-08-02")).toEqual(["2027-07-31", "2027-08-01", "2027-08-02"]);
    expect(daysOf("2027-07-03")).toEqual(["2027-07-03"]);
    expect(daysOf("2027-07-03", "2027-07-01")).toEqual(["2027-07-03"]);
    expect(dayCount("2027-07-03", "2027-07-04")).toBe(2);
    expect(onDays("2027-07-03", "2027-07-04", "2027-07-04")).toBe(true);
    expect(onDays("2027-07-03", null, "2027-07-04")).toBe(false);
  });
  it("reads as a range with the number of days", () => {
    expect(daysText("2027-07-03", "2027-07-04")).toBe("3–4 Jul 2027 (2 days)");
    expect(daysText("2027-07-03")).toMatch(/^Sat,? 3 Jul 2027$/);
    expect(gigDate({ arriveBy: new Date("2027-07-03T17:00:00Z"), timezone: "Europe/London", lastDay: "2027-07-04" })).toBe("3–4 Jul 2027 (2 days)");
    expect(gigDate({ arriveBy: new Date("2027-07-03T17:00:00Z"), timezone: "Europe/London", lastDay: null })).toMatch(/^Sat,? 3 Jul 2027$/);
  });
});

describe("buildSchedule over several days", () => {
  it("finishes on the last day at the finish time", () => {
    const s = buildSchedule("2027-07-03", { arrive: "11:00", setStart: "12:00", setEnd: "18:00" }, "Europe/London", "2027-07-04");
    expect(s.setStart.toISOString()).toBe("2027-07-03T11:00:00.000Z");
    expect(s.setEnd?.toISOString()).toBe("2027-07-04T17:00:00.000Z");
  });
  it("rolls a late finish on the last day past midnight", () => {
    const s = buildSchedule("2027-07-03", { arrive: "21:00", setStart: "22:00", setEnd: "02:00" }, "Europe/London", "2027-07-04");
    expect(s.setEnd?.toISOString()).toBe("2027-07-05T01:00:00.000Z");
  });
  it("is unchanged for one day", () => {
    const one = buildSchedule("2027-07-03", { arrive: "19:00", setStart: "20:00", setEnd: "23:00" }, "Europe/London", null);
    expect(one.setEnd?.toISOString()).toBe("2027-07-03T22:00:00.000Z");
  });
});

describe("proposal lines over several days", () => {
  const own = { artistIds: new Set<string>(), venueIds: new Set<string>() };
  const line = (endDate: string) => JSON.stringify([{ date: "2027-07-03", endDate, startTime: "12:00", sale: "1500" }]);
  it("keeps a later last day, and drops one the same as the first", () => {
    expect(parseProposalLines(line("2027-07-04"), "GBP", own)[0].endDate).toBe("2027-07-04");
    expect(parseProposalLines(line("2027-07-03"), "GBP", own)[0].endDate).toBe("");
    expect(parseProposalLines(line(""), "GBP", own)[0].endDate).toBe("");
  });
  it("names the line when the last day is before the first", () => {
    const two = JSON.stringify([
      { date: "2027-07-03", startTime: "12:00" },
      { date: "2027-07-03", endDate: "2027-07-01", startTime: "12:00" },
    ]);
    expect(() => parseProposalLines(two, "GBP", own)).toThrow("The last day can't be before the first day on line 2");
  });
  it("shows the range to the customer", () => {
    const day = (k: string) => `day ${k}`;
    expect(lineDays({ date: "2027-07-03", endDate: "2027-07-04" }, day)).toBe("3–4 Jul 2027 (2 days)");
    expect(lineDays({ date: "2027-07-03", endDate: "" }, day)).toBe("day 2027-07-03");
  });
});

describe("telling the act about a change of last day", () => {
  const base = {
    status: "CONFIRMED",
    timezone: "Europe/London",
    arriveBy: new Date("2027-07-03T10:00:00Z"),
    soundcheckAt: null,
    setStart: new Date("2027-07-03T11:00:00Z"),
    setEnd: new Date("2027-07-03T17:00:00Z"),
    venueName: "Hall",
    artistFeeMinor: 0,
    currency: "GBP",
  };
  it("names the new last day once, not the same off-stage time on another day", () => {
    const after = { ...base, lastDay: "2027-07-04", setEnd: new Date("2027-07-04T17:00:00Z") };
    const changes = describeChanges({ ...base, lastDay: null }, after);
    expect(changes).toHaveLength(1);
    expect(changes[0][0]).toBe("Last day");
    expect(changes[0][1]).toBe("One day");
    expect(changes[0][2]).toMatch(/^Sun,? 4 Jul 2027$/);
  });
});

describe("team time off", () => {
  const today = "2027-07-01";
  it("defaults to one day and allows the past month, not earlier", () => {
    expect(checkTimeOffRange("2027-07-05", "", today)).toEqual({ startDate: "2027-07-05", endDate: "2027-07-05" });
    expect(checkTimeOffRange("2027-06-20", "2027-06-21", today)).toEqual({ startDate: "2027-06-20", endDate: "2027-06-21" });
    expect(checkTimeOffRange("2027-05-01", "2027-05-02", today)).toEqual({ error: "That's more than a month ago" });
    expect(checkTimeOffRange("2027-07-05", "2027-07-04", today)).toEqual({ error: "The last day can't be before the first day" });
    expect(checkTimeOffRange("", "", today)).toEqual({ error: "Choose the first day off" });
    expect("error" in checkTimeOffRange("2027-07-01", "2028-07-01", today)).toBe(true);
  });
  it("finds who is off on a day", () => {
    const entries = [
      { id: "a", userId: "u1", name: "Lucy", startDate: "2027-07-05", endDate: "2027-07-09", note: "Holiday" },
      { id: "b", userId: "u2", name: "Tom", startDate: "2027-07-10", endDate: "2027-07-10", note: "" },
    ];
    expect(offOn(entries, "2027-07-09").map((e) => e.name)).toEqual(["Lucy"]);
    expect(offOn(entries, "2027-07-10").map(timeOffText)).toEqual(["Tom"]);
    expect(timeOffText(entries[0])).toBe("Lucy, Holiday");
  });
});
