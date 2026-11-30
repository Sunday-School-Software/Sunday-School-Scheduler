import { describe, expect, it } from "@jest/globals";
import { formatDate, formatLongDate, formatShortDate, nextSundays } from "./dates.ts";

// jest.config.js runs the tests in America/Denver, where midnight UTC is
// still the day before.
describe("formatDate", () => {
  it.each([
    ["2026-11-22", "November 22, 2026"],
    ["2026-12-01", "December 1, 2026"],
    ["2027-01-03", "January 3, 2027"],
  ])("writes %s as %s", (date, expected) => {
    expect(formatDate(date)).toBe(expected);
  });
});

describe("formatShortDate", () => {
  it.each([
    ["2026-11-22", "Nov 22"],
    ["2026-12-01", "Dec 1"],
    ["2027-01-03", "Jan 3"],
  ])("writes %s as %s", (date, expected) => {
    expect(formatShortDate(date)).toBe(expected);
  });
});

describe("formatLongDate", () => {
  it.each([
    ["2026-12-06", "Sunday, December 6, 2026"],
    ["2027-01-03", "Sunday, January 3, 2027"],
  ])("writes %s as %s", (date, expected) => {
    expect(formatLongDate(date)).toBe(expected);
  });
});

describe("nextSundays", () => {
  it("starts from the coming Sunday on a weekday", () => {
    // Tuesday, Dec 1, 2026.
    expect(nextSundays(new Date(2026, 11, 1, 9), 4)).toEqual(["2026-12-06", "2026-12-13", "2026-12-20", "2026-12-27"]);
  });

  it("counts today when it's a Sunday, even late in the evening", () => {
    expect(nextSundays(new Date(2026, 11, 6, 23, 30), 2)).toEqual(["2026-12-06", "2026-12-13"]);
  });

  it("starts from tomorrow late on a Saturday", () => {
    expect(nextSundays(new Date(2026, 11, 5, 23, 30), 1)).toEqual(["2026-12-06"]);
  });

  it("crosses into the next month and year", () => {
    expect(nextSundays(new Date(2026, 11, 28), 2)).toEqual(["2027-01-03", "2027-01-10"]);
  });
});
