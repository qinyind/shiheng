import test from "node:test";
import assert from "node:assert/strict";
import { daySituationOnDate, dayTypeOnDate, suggestedDayType } from "./dayType.ts";
import type { Timing } from "./types.ts";

const TIMING: Timing = "beforeDinner";
const DATE = "2026-08-16"; // Sunday; ISO week Mon 2026-08-10 .. Sun 2026-08-16

const completed = {
  dayTargets: {} as Record<string, { dayType: "training" | "rest" }>,
  dayTypes: {} as Record<string, "training" | "rest">,
  timing: TIMING,
  setupCompleted: true,
  trainingDaysPerWeek: 4 as number | null,
};

test("frozen snapshot wins even when timing is none and dayTypes disagree", () => {
  assert.equal(
    dayTypeOnDate("2026-08-16", {
      dayTargets: { "2026-08-16": { dayType: "training" } },
      dayTypes: { "2026-08-16": "rest" },
      timing: "none",
    }),
    "training",
  );
  assert.equal(
    daySituationOnDate("2026-08-16", {
      ...completed,
      dayTargets: { "2026-08-16": { dayType: "training" } },
      dayTypes: { "2026-08-16": "rest" },
      timing: "none",
    }),
    "training",
  );
});

test("no snapshot + timing none → rest even if dayTypes says training", () => {
  assert.equal(
    dayTypeOnDate("2026-08-16", {
      dayTargets: {},
      dayTypes: { "2026-08-16": "training" },
      timing: "none",
    }),
    "rest",
  );
});

test("no snapshot + dayTypes rest → rest", () => {
  assert.equal(
    dayTypeOnDate("2026-08-16", {
      dayTargets: {},
      dayTypes: { "2026-08-16": "rest" },
      timing: TIMING,
    }),
    "rest",
  );
});

test("已完成设置、无快照无 dayTypes → pending，dayTypeOnDate 为 rest 不是 training", () => {
  assert.equal(daySituationOnDate(DATE, completed), "pending");
  assert.equal(dayTypeOnDate(DATE, completed), "rest");
});

test("示例未完成设置、无 dayTypes → training（保持演示）", () => {
  assert.equal(daySituationOnDate(DATE, { ...completed, setupCompleted: false }), "training");
  assert.equal(dayTypeOnDate(DATE, { ...completed, setupCompleted: false }), "training");
});

test("已完成且每周 0 天 → rest，不是 pending", () => {
  assert.equal(daySituationOnDate(DATE, { ...completed, trainingDaysPerWeek: 0 }), "rest");
  assert.equal(dayTypeOnDate(DATE, { ...completed, trainingDaysPerWeek: 0 }), "rest");
  assert.equal(
    daySituationOnDate(DATE, { ...completed, trainingDaysPerWeek: 0, dayTypes: { [DATE]: "training" } }),
    "training",
  );
});

test("有 dayTypes 覆盖 → 用覆盖值，不是 pending", () => {
  assert.equal(daySituationOnDate(DATE, { ...completed, dayTypes: { [DATE]: "training" } }), "training");
  assert.equal(daySituationOnDate(DATE, { ...completed, dayTypes: { [DATE]: "rest" } }), "rest");
});

test("suggestedDayType：本周已确认力训少于 N 建议 training，满了建议 rest", () => {
  assert.equal(suggestedDayType(DATE, completed), "training");
  assert.equal(
    suggestedDayType(DATE, {
      ...completed,
      dayTypes: {
        "2026-08-10": "training",
        "2026-08-11": "training",
        "2026-08-12": "training",
        "2026-08-13": "training",
      },
    }),
    "rest",
  );
});

test("suggestedDayType：N=0 或 timing none → rest；N 缺省 → 无建议", () => {
  assert.equal(suggestedDayType(DATE, { ...completed, trainingDaysPerWeek: 0 }), "rest");
  assert.equal(suggestedDayType(DATE, { ...completed, timing: "none" }), "rest");
  assert.equal(suggestedDayType(DATE, { ...completed, trainingDaysPerWeek: null }), null);
});
