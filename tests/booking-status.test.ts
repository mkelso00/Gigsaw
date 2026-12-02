import { describe, expect, it } from "vitest";
import { AUTOMATIC_CHANGES, checkStatusChange, needsAct, reopensTime, settlesNow, statusChoices } from "@/domain/bookings/status";
import { BOOKING_STATUSES } from "@/lib/constants";

// The rulebook for booking status (src/domain/bookings/status.ts).

const now = new Date("2027-03-10T12:00:00Z");
const past = { artistId: "act", eventId: null, setStart: new Date("2027-03-01T19:00:00Z") };
const future = { ...past, setStart: new Date("2027-04-01T19:00:00Z") };

describe("which status changes are allowed", () => {
  it("lets an open gig move between the open statuses and be cancelled", () => {
    for (const from of ["ENQUIRY", "PENDING", "AWAITING", "HOLD", "CONFIRMED"])
      for (const to of ["ENQUIRY", "PENDING", "AWAITING", "HOLD", "CONFIRMED", "CANCELLED"]) expect(checkStatusChange(from, to, future, now).ok).toBe(true);
  });

  it("settles only a confirmed gig, and only once it has started", () => {
    expect(checkStatusChange("CONFIRMED", "SETTLED", past, now).ok).toBe(true);
    expect(checkStatusChange("CONFIRMED", "SETTLED", future, now)).toEqual({ ok: false, reason: expect.stringMatching(/hasn't happened yet/) });
    for (const from of ["ENQUIRY", "PENDING", "AWAITING", "HOLD", "CANCELLED"]) expect(checkStatusChange(from, "SETTLED", past, now).ok).toBe(false);
  });

  it("lets a settled gig go back to Confirmed and nowhere else", () => {
    expect(checkStatusChange("SETTLED", "CONFIRMED", past, now).ok).toBe(true);
    for (const to of ["ENQUIRY", "PENDING", "AWAITING", "HOLD", "CANCELLED"])
      expect(checkStatusChange("SETTLED", to, past, now)).toEqual({ ok: false, reason: expect.stringMatching(/only go back to Confirmed/) });
  });

  it("reopens a cancelled gig through the usual steps, never straight to Confirmed or Settled", () => {
    for (const to of ["ENQUIRY", "PENDING", "AWAITING", "HOLD"]) expect(checkStatusChange("CANCELLED", to, future, now).ok).toBe(true);
    expect(checkStatusChange("CANCELLED", "CONFIRMED", future, now)).toEqual({ ok: false, reason: expect.stringMatching(/Reopen it as Pending/) });
    expect(checkStatusChange("CANCELLED", "SETTLED", past, now).ok).toBe(false);
  });

  it("asks for an act where the status needs one (a wedding's gig can be held without)", () => {
    const noAct = { ...future, artistId: null };
    expect(checkStatusChange("PENDING", "AWAITING", noAct, now)).toEqual({ ok: false, reason: expect.stringMatching(/Add an act first/) });
    expect(checkStatusChange("PENDING", "HOLD", noAct, now).ok).toBe(false);
    expect(checkStatusChange("PENDING", "HOLD", { ...noAct, eventId: "wedding" }, now).ok).toBe(true);
    expect(checkStatusChange("PENDING", "ENQUIRY", noAct, now).ok).toBe(true);
    expect(needsAct("CONFIRMED", false)).toBe(true);
    expect(needsAct("HOLD", true)).toBe(false);
  });

  it("treats no change as fine, and refuses a status that doesn't exist", () => {
    expect(checkStatusChange("SETTLED", "SETTLED", future, now).ok).toBe(true);
    expect(checkStatusChange("PENDING", "BOOKED", future, now).ok).toBe(false);
  });

  it("allows every change Gigsaw makes by itself", () => {
    for (const c of AUTOMATIC_CHANGES) expect(checkStatusChange(c.from, c.to, past, now), `${c.from} → ${c.to}: ${c.why}`).toEqual({ ok: true });
  });
});

describe("the status picker", () => {
  it("shows the gig's own status first, then only the changes allowed from it", () => {
    expect(statusChoices("CANCELLED", future, now)).toEqual(["CANCELLED", "ENQUIRY", "PENDING", "AWAITING", "HOLD"]);
    expect(statusChoices("SETTLED", past, now)).toEqual(["SETTLED", "CONFIRMED"]);
    // Settled only shows once the gig has started.
    expect(statusChoices("CONFIRMED", future, now)).not.toContain("SETTLED");
    expect(statusChoices("CONFIRMED", past, now)).toContain("SETTLED");
  });

  it("still lists statuses that need an act when there's none yet (saving says to add one)", () => {
    expect(statusChoices("PENDING", { ...future, artistId: null }, now)).toContain("AWAITING");
  });

  it("covers every status from an open gig", () => {
    expect(new Set(statusChoices("CONFIRMED", past, now))).toEqual(new Set(BOOKING_STATUSES));
  });
});

describe("reopening runs the double-booking check", () => {
  it("is reopening when a gig starts holding the act's time again", () => {
    expect(reopensTime("CANCELLED", "PENDING")).toBe(true);
    expect(reopensTime("CANCELLED", "AWAITING")).toBe(true);
    expect(reopensTime("ENQUIRY", "HOLD")).toBe(true);
    expect(reopensTime("ENQUIRY", "CONFIRMED")).toBe(true);
  });

  it("isn't when the gig already held the time, or still doesn't", () => {
    expect(reopensTime("PENDING", "CONFIRMED")).toBe(false);
    expect(reopensTime("HOLD", "AWAITING")).toBe(false);
    expect(reopensTime("CANCELLED", "ENQUIRY")).toBe(false);
    expect(reopensTime("CONFIRMED", "CANCELLED")).toBe(false);
  });
});

describe("settling", () => {
  it("settles a confirmed gig that's happened and is paid both ways", () => {
    expect(settlesNow({ status: "CONFIRMED", setStart: past.setStart }, { toCollect: 0, toPay: 0 }, now)).toBe(true);
  });
  it("doesn't while money is owed, before the gig, or for any other status", () => {
    expect(settlesNow({ status: "CONFIRMED", setStart: past.setStart }, { toCollect: 1, toPay: 0 }, now)).toBe(false);
    expect(settlesNow({ status: "CONFIRMED", setStart: past.setStart }, { toCollect: 0, toPay: 1 }, now)).toBe(false);
    expect(settlesNow({ status: "CONFIRMED", setStart: future.setStart }, { toCollect: 0, toPay: 0 }, now)).toBe(false);
    expect(settlesNow({ status: "HOLD", setStart: past.setStart }, { toCollect: 0, toPay: 0 }, now)).toBe(false);
  });
});
