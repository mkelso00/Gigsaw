import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { buildSteps, progressOf, readSkipped, guideState } = await import("@/lib/setup-guide");

const nothing = {
  hasAddress: false,
  hasEmail: true,
  hasLogo: false,
  hasBank: false,
  teamSize: 1,
  acts: 0,
  venues: 0,
  customers: 0,
  testEmailSent: false,
  bookings: 0,
  demo: false,
};

describe("setup guide", () => {
  it("starts with nothing done and points at the business details", () => {
    const p = progressOf(buildSteps(nothing, ""));
    expect(p.total).toBe(9);
    expect(p.finished).toBe(0);
    expect(p.next?.key).toBe("business");
    expect(p.complete).toBe(false);
  });

  it("ticks steps off from the business's data, and counts skipped optional steps", () => {
    const p = progressOf(buildSteps({ ...nothing, hasAddress: true, hasBank: true, acts: 3 }, "team,customers"));
    const state = Object.fromEntries(p.steps.map((s) => [s.key, s.done ? "done" : s.skipped ? "skipped" : "todo"]));
    expect(state).toMatchObject({ business: "done", bank: "done", acts: "done", team: "skipped", customers: "skipped", logo: "todo", venues: "todo" });
    expect(p.finished).toBe(5);
    expect(p.next?.key).toBe("logo");
  });

  it("only lets optional steps be skipped, and a done step isn't shown as skipped", () => {
    expect([...readSkipped("team, acts,firstBooking,logo,nonsense")]).toEqual(["team", "logo"]);
    const p = progressOf(buildSteps({ ...nothing, teamSize: 3 }, "team,acts"));
    const team = p.steps.find((s) => s.key === "team")!;
    expect(team.done).toBe(true);
    expect(team.skipped).toBe(false);
    expect(p.steps.find((s) => s.key === "acts")!.skipped).toBe(false);
  });

  it("adds Clear the sample data only while there is some", () => {
    expect(buildSteps(nothing, "").some((s) => s.key === "demo")).toBe(false);
    const withDemo = progressOf(buildSteps({ ...nothing, demo: true }, ""));
    expect(withDemo.total).toBe(10);
    expect(withDemo.steps.at(-1)?.key).toBe("demo");
  });

  it("is complete when every step is done or skipped", () => {
    const all = { ...nothing, hasAddress: true, hasLogo: true, hasBank: true, teamSize: 2, acts: 1, venues: 1, customers: 1, bookings: 1 };
    expect(progressOf(buildSteps(all, "")).complete).toBe(false);
    expect(progressOf(buildSteps(all, "testEmail")).complete).toBe(true);
  });

  it("shows the wizard and checklist only to businesses added with the guide", () => {
    const at = new Date();
    expect(guideState({ setupGuideAt: null, setupWizardDoneAt: null, setupClosedAt: null })).toEqual({ wizard: false, checklist: false });
    expect(guideState({ setupGuideAt: at, setupWizardDoneAt: null, setupClosedAt: null })).toEqual({ wizard: true, checklist: true });
    expect(guideState({ setupGuideAt: at, setupWizardDoneAt: at, setupClosedAt: null })).toEqual({ wizard: false, checklist: true });
    expect(guideState({ setupGuideAt: at, setupWizardDoneAt: at, setupClosedAt: at })).toEqual({ wizard: false, checklist: false });
  });
});
