import { describe, expect, it } from "vitest";
import { actFeedEvent, type ActFeedBooking, type ActFeedOptions } from "@/lib/act-calendar";
import { playingOn } from "@/lib/lineup";

// Who's playing a gig (src/lib/lineup.ts playingOn), as each member's calendar shows it.

const p = (id: string, firstName: string, surname = "", alias = "") => ({ id, firstName, surname, alias });
const SAM = p("sam", "Sam", "Lee");
const JO = p("jo", "Jo", "Drummond");
const ALEX = p("alex", "Alex", "Hart", "Lexi");
const DEP = p("dep", "Dan", "Dep");

describe("who's playing a gig", () => {
  it("lists the act's people, by their stage name when they have one", () => {
    expect(playingOn({ artist: { members: [{ person: SAM }, { person: ALEX }] }, lineup: [] })).toEqual(["Sam Lee", "Lexi"]);
  });

  it("leaves out anyone off this gig and adds stand-ins, marked", () => {
    const gig = {
      artist: { members: [{ person: SAM }, { person: JO }] },
      lineup: [
        { change: "OUT", person: JO },
        { change: "IN", person: DEP },
      ],
    };
    expect(playingOn(gig)).toEqual(["Sam Lee", "Dan Dep (standing in)"]);
  });

  it("counts the people in acts inside a band once each, and nobody for a gig with no act", () => {
    const band = { members: [{ person: SAM }], partActs: [{ child: { members: [{ person: JO }, { person: SAM }] } }] };
    expect(playingOn({ artist: band, lineup: [] })).toEqual(["Sam Lee", "Jo Drummond"]);
    expect(playingOn({ artist: null, lineup: [] })).toEqual([]);
  });

  it("puts the line-up in a band's calendar entry, but not a solo act's", () => {
    const opts: ActFeedOptions = { baseUrl: "https://app.gigsaw.live", viewer: { ownActIds: ["band"], person: true }, planExtras: [] };
    const base = {
      id: "g1",
      artistId: "band",
      status: "CONFIRMED",
      eventName: "",
      timezone: "Europe/London",
      arriveBy: new Date("2027-03-04T18:00:00Z"),
      soundcheckAt: null,
      setStart: new Date("2027-03-04T19:00:00Z"),
      setEnd: null,
      dayContact: "",
      travel: "",
      accommodation: "",
      hospitality: "",
      currency: "GBP",
      dealType: "BUY_SELL",
      feeMinor: 0,
      artistFeeMinor: null,
      commissionPct: 0,
      updatedAt: new Date("2027-01-01T00:00:00Z"),
      venue: { name: "The Crown", address: "", city: "Leeds", country: "", notes: "" },
      promoter: null,
      agent: null,
      event: null,
    };
    const band = { ...base, artist: { name: "The Owls", members: [{ person: SAM }, { person: JO }], partActs: [] }, lineup: [{ change: "IN", person: DEP }] };
    expect(actFeedEvent(band as unknown as ActFeedBooking, opts).description).toContain("Line-up: Sam Lee, Jo Drummond, Dan Dep (standing in)");
    const solo = { ...base, artist: { name: "Sam Lee", members: [{ person: SAM }], partActs: [] }, lineup: [] };
    expect(actFeedEvent(solo as unknown as ActFeedBooking, opts).description).not.toContain("Line-up");
  });
});
