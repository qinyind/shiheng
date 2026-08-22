import test from "node:test";
import assert from "node:assert/strict";
import { isoWeekDates, isoWeekStart, keyForDate, rollingWindowDates, shiftDate, todayString } from "./dates.ts";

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
