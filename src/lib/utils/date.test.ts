import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatDate,
  getCountdown,
  getLocalDateTime,
  getMsUntil,
  getSeconds,
  isFuture,
  toDateTimeInputString
} from "./date";

// The tests run in Europe/Berlin (see vitest.config.ts).
const setNow = (date: string) => vi.setSystemTime(new Date(date));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("getLocalDateTime", () => {
  it("pads single digits", () => {
    setNow("2027-02-03T04:05:00Z");
    expect(getLocalDateTime()).toBe("2027-02-03T05:05");
  });

  it("uses the local year at the turn of the year", () => {
    setNow("2026-12-31T23:30:00Z");
    expect(getLocalDateTime()).toBe("2027-01-01T00:30");
  });
});

describe("toDateTimeInputString", () => {
  it.each([
    ["before the change to summer time", "2027-03-28T00:59:00Z", "2027-03-28T01:59"],
    ["after the change to summer time", "2027-03-28T01:00:00Z", "2027-03-28T03:00"],
    ["before the change to winter time", "2027-10-31T00:30:00Z", "2027-10-31T02:30"],
    ["after the change to winter time", "2027-10-31T01:30:00Z", "2027-10-31T02:30"],
    ["at the turn of the year", "2026-12-31T23:00:00Z", "2027-01-01T00:00"],
    ["on a leap day", "2028-02-29T12:00:00Z", "2028-02-29T13:00"]
  ])("converts to local time %s", (_, iso, expected) => {
    expect(toDateTimeInputString(iso)).toBe(expected);
  });

  it.each([undefined, "", "not a date"])("returns an empty string for %j", (value) => {
    expect(toDateTimeInputString(value)).toBe("");
  });
});

describe("formatDate", () => {
  it("formats the local day", () => {
    const expected = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
      new Date(2027, 0, 1)
    );
    expect(formatDate("2026-12-31T23:30:00Z")).toBe(expected);
  });

  it("throws for an invalid date", () => {
    expect(() => formatDate("not a date")).toThrow(RangeError);
  });
});

describe("getCountdown", () => {
  beforeEach(() => setNow("2027-01-01T00:00:00Z"));

  it("splits the remaining time into units", () => {
    expect(getCountdown("2027-01-03T03:04:05Z")).toEqual({
      days: 2,
      hours: 3,
      minutes: 4,
      seconds: 5
    });
  });

  it.each([
    ["one millisecond before a full day", "2027-01-01T23:59:59.999Z", [0, 23, 59, 59]],
    ["at exactly one day", "2027-01-02T00:00:00Z", [1, 0, 0, 0]],
    ["below one second", "2027-01-01T00:00:00.999Z", [0, 0, 0, 0]],
    ["at the target", "2027-01-01T00:00:00Z", [0, 0, 0, 0]],
    ["after the target", "2026-12-01T00:00:00Z", [0, 0, 0, 0]]
  ])("is correct %s", (_, target, expected) => {
    expect(Object.values(getCountdown(target))).toEqual(expected);
  });

  it("counts real hours across the change to summer time", () => {
    setNow("2027-03-27T12:00:00+01:00");
    expect(getCountdown("2027-03-28T12:00:00+02:00")).toMatchObject({ days: 0, hours: 23 });
  });

  it("matches getSeconds", () => {
    expect(getSeconds(getCountdown("2027-02-15T13:14:15Z"))).toBe(
      getMsUntil("2027-02-15T13:14:15Z") / 1000
    );
  });
});

describe("getMsUntil", () => {
  it("is negative for past dates", () => {
    setNow("2027-01-01T00:00:01Z");
    expect(getMsUntil("2027-01-01T00:00:00Z")).toBe(-1000);
  });
});

describe("isFuture", () => {
  beforeEach(() => setNow("2027-01-01T00:00:00.000Z"));

  it.each([
    ["one millisecond ahead", "2027-01-01T00:00:00.001Z", true],
    ["now", "2027-01-01T00:00:00.000Z", false],
    ["one millisecond ago", "2026-12-31T23:59:59.999Z", false],
    ["that only looks ahead because of its time zone", "2027-01-01T00:30:00+01:00", false]
  ])("handles a date %s", (_, date, expected) => {
    expect(isFuture(date)).toBe(expected);
  });
});
