import { monthWindow } from "./month-window";

describe("monthWindow", () => {
  it("starts and ends the month at midnight on the laboratory's own clock", () => {
    const w = monthWindow(new Date("2026-12-23T12:00:00Z"), "Asia/Colombo");
    expect(w.start.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(w.end.toISOString()).toBe("2026-12-31T18:30:00.000Z");
  });

  it("is already the next month in Colombo while it is still the old one in UTC", () => {
    const w = monthWindow(new Date("2026-12-31T19:00:00Z"), "Asia/Colombo");
    expect(w.start.toISOString()).toBe("2026-12-31T18:30:00.000Z");
    expect(w.end.toISOString()).toBe("2027-01-31T18:30:00.000Z");
  });

  it("handles a timezone behind UTC", () => {
    const w = monthWindow(new Date("2027-01-01T02:00:00Z"), "America/New_York");
    expect(w.start.toISOString()).toBe("2026-12-01T05:00:00.000Z");
    expect(w.end.toISOString()).toBe("2027-01-01T05:00:00.000Z");
  });

  it("handles a clock change inside the month", () => {
    const w = monthWindow(new Date("2026-03-20T12:00:00Z"), "America/New_York");
    expect(w.start.toISOString()).toBe("2026-03-01T05:00:00.000Z");
    expect(w.end.toISOString()).toBe("2026-04-01T04:00:00.000Z");
  });

  it("gives back-to-back months with no gap or overlap", () => {
    const december = monthWindow(new Date("2026-12-10T00:00:00Z"), "Asia/Colombo");
    expect(monthWindow(december.end, "Asia/Colombo").start).toEqual(december.end);
    expect(monthWindow(new Date(december.end.getTime() - 1), "Asia/Colombo")).toEqual(december);
  });

  it("falls back to UTC for a timezone it does not know", () => {
    const w = monthWindow(new Date("2026-12-23T12:00:00Z"), "Not/AZone");
    expect(w.timeZone).toBe("UTC");
    expect(w.start.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });
});
