import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PROFILE } from "./constants.ts";
import { planLabelFor, targetsFor } from "./calcs.ts";
import { round } from "./numbers.ts";
import {
  appendPlanVersion,
  formatPlanChangeCopy,
  formatPlanVersionCopy,
  formatPlanVersionDate,
  makePlanVersion,
  planChanged,
  previewPlanChange,
  resolvePlanVersions,
  type PlanVersion,
} from "./planVersion.ts";

const TODAY = "2026-08-22";
const NONE = { ...DEFAULT_PROFILE, timing: "none" as const };

function version(overrides: Partial<PlanVersion> = {}): PlanVersion {
  return {
    id: "pv1",
    effectiveDate: TODAY,
    goal: "cut",
    timing: "none",
    planLabel: "8 减脂 · 无训练安排",
    reason: "手动调整方案",
    ...overrides,
  };
}

test("resolvePlanVersions missing/invalid → []", () => {
  assert.deepEqual(resolvePlanVersions(undefined), []);
  assert.deepEqual(resolvePlanVersions(null), []);
  assert.deepEqual(resolvePlanVersions("nope"), []);
  assert.deepEqual(resolvePlanVersions({}), []);
  assert.deepEqual(resolvePlanVersions(1), []);
});

test("resolvePlanVersions drops invalid rows; last same id wins", () => {
  const resolved = resolvePlanVersions([
    version(),
    { id: "", effectiveDate: TODAY, goal: "cut", timing: "none", planLabel: "x", reason: "y" },
    { id: "pv2", effectiveDate: "nope", goal: "cut", timing: "none", planLabel: "x", reason: "y" },
    { id: "pv3", effectiveDate: TODAY, goal: "bulk", timing: "none", planLabel: "x", reason: "y" },
    { id: "pv4", effectiveDate: TODAY, goal: "cut", timing: "lunch", planLabel: "x", reason: "y" },
    { id: "pv5", effectiveDate: TODAY, goal: "cut", timing: "none", planLabel: "", reason: "y" },
    { id: "pv6", effectiveDate: TODAY, goal: "cut", timing: "none", planLabel: "x", reason: "" },
    version({ id: "pv1", planLabel: "replaced" }),
    null,
  ]);
  assert.deepEqual(resolved, [version({ planLabel: "replaced" })]);
});

test("planChanged only looks at goal and timing", () => {
  assert.equal(planChanged(DEFAULT_PROFILE, DEFAULT_PROFILE), false);
  const otherOnly = { ...DEFAULT_PROFILE, weight: 80, age: 30, level: "advanced" as const };
  assert.equal(planChanged(DEFAULT_PROFILE, otherOnly), false);
  assert.equal(planChanged(DEFAULT_PROFILE, { ...DEFAULT_PROFILE, timing: "none" }), true);
  assert.equal(planChanged(DEFAULT_PROFILE, { ...DEFAULT_PROFILE, goal: "gain" }), true);
});

test("previewPlanChange uses planLabelFor and targetsFor", () => {
  const preview = previewPlanChange(DEFAULT_PROFILE, NONE);
  assert.equal(preview.fromLabel, planLabelFor(DEFAULT_PROFILE));
  assert.equal(preview.toLabel, planLabelFor(NONE));
  assert.deepEqual(preview.trainingFrom, targetsFor(DEFAULT_PROFILE, "training"));
  assert.deepEqual(preview.trainingTo, targetsFor(NONE, "training"));
  assert.deepEqual(preview.restFrom, targetsFor(DEFAULT_PROFILE, "rest"));
  assert.deepEqual(preview.restTo, targetsFor(NONE, "rest"));
});

test("makePlanVersion + appendPlanVersion keep same-day rows", () => {
  const first = makePlanVersion("a", NONE, TODAY);
  const second = makePlanVersion("b", { ...NONE, goal: "gain" }, TODAY);
  assert.deepEqual(first, {
    id: "a",
    effectiveDate: TODAY,
    goal: "cut",
    timing: "none",
    planLabel: planLabelFor(NONE),
    reason: "手动调整方案",
  });
  const list = appendPlanVersion(appendPlanVersion([], first), second);
  assert.equal(list.length, 2);
  assert.equal(list[0].id, "a");
  assert.equal(list[1].id, "b");
  assert.equal(list[1].planLabel, planLabelFor({ ...NONE, goal: "gain" }));
});

test("formatPlanChangeCopy locks chrome and rounded macros", () => {
  const preview = previewPlanChange(DEFAULT_PROFILE, NONE);
  const copy = formatPlanChangeCopy(preview);
  assert.equal(copy.title, "确认调整方案？");
  assert.equal(copy.confirm, "确认调整");
  assert.equal(copy.fromLine, `当前：${preview.fromLabel}`);
  assert.equal(copy.toLine, `改为：${preview.toLabel}`);
  assert.equal(copy.trainingKcal, `力训日热量 ${round(preview.trainingFrom.kcal)} → ${round(preview.trainingTo.kcal)} kcal`);
  assert.equal(copy.restKcal, `休息日热量 ${round(preview.restFrom.kcal)} → ${round(preview.restTo.kcal)} kcal`);
  assert.equal(copy.protein, `力训日蛋白质 ${round(preview.trainingFrom.protein)} → ${round(preview.trainingTo.protein)} g`);
  assert.equal(
    copy.body,
    `${copy.fromLine}\n${copy.toLine}\n\n${copy.trainingKcal}\n${copy.restKcal}\n${copy.protein}`,
  );
});

test("formatPlanVersionCopy and date lock chrome", () => {
  const copy = formatPlanVersionCopy();
  assert.equal(copy.title, "方案调整");
  assert.equal(copy.empty, "还没有方案调整记录");
  assert.equal(copy.reason, "手动调整方案");
  assert.equal(formatPlanVersionDate(TODAY), "2026年8月22日");
});
