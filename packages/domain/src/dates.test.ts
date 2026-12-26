import test from "node:test";
import assert from "node:assert/strict";
import {
  isoWeekday,
  isoWeekdayLabel,
  isoWeekDates,
  isoWeekKey,
  isoWeekStart,
  keyForDate,
  rollingWindowDates,
  shiftDate,
  todayString,
} from "./dates.ts";

test("todayString uses yyyy-MM-dd", () => {
  assert.match(todayString(), /^\d{4}-\d{2}-\d{2}$/);
});

test("keyForDate formats a local date", () => {
  assert.equal(keyForDate(new Date(2026, 7, 6)), "2026-08-06");
});

test("shiftDate moves across month and year boundaries", () => {
  assert.equal(shiftDate("2026-08-31", 1), "2026-09-01");
  assert.equal(shiftDate("2026-01-01", -1), "2025-12-31");
});

test("isoWeekStart 周一起，周日回落到本周一", () => {
  assert.equal(isoWeekStart("2026-08-10"), "2026-08-10"); // Mon
  assert.equal(isoWeekStart("2026-08-12"), "2026-08-10"); // Wed
  assert.equal(isoWeekStart("2026-08-16"), "2026-08-10"); // Sun
});

test("isoWeekDates 返回周一到周日 7 天", () => {
  assert.deepEqual(isoWeekDates("2026-08-16"), [
    "2026-08-10",
    "2026-08-11",
    "2026-08-12",
    "2026-08-13",
    "2026-08-14",
    "2026-08-15",
    "2026-08-16",
  ]);
});

test("rollingWindowDates 是 asOf 往前 6 天的闭区间", () => {
  assert.deepEqual(rollingWindowDates("2026-08-16"), isoWeekDates("2026-08-16"));
  assert.equal(rollingWindowDates("2026-01-02")[0], "2025-12-27");
  assert.equal(rollingWindowDates("2026-08-12").at(-1), "2026-08-12");
});

test("isoWeekday 严格返回 ISO 1..7 且 isoWeekKey 正确处理跨年周", () => {
  assert.equal(isoWeekday("2026-04-06"), 1); // Mon
  assert.equal(isoWeekday("2026-04-10"), 5); // Fri
  assert.equal(isoWeekday("2026-04-12"), 7); // Sun
  assert.equal(isoWeekdayLabel(1), "周一");
  assert.equal(isoWeekdayLabel(7), "周日");

  assert.equal(isoWeekKey("2026-01-01"), "2026-W01");
  assert.equal(isoWeekKey("2025-12-29"), "2026-W01"); // Mon of ISO week containing Thu 2026-01-01
  assert.equal(isoWeekKey("2020-12-31"), "2020-W53");
  assert.equal(isoWeekKey("2026-04-12"), "2026-W15");
});
