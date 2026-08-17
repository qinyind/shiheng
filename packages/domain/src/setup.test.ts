import test from "node:test";
import assert from "node:assert/strict";
import { examplePlanLabel, normalizeTrainingDaysPerWeek, resolveSetupCompleted, resolveTrainingDaysPerWeek } from "./setup.ts";

test("resolveSetupCompleted: missing key on an object means existing user → true", () => {
  assert.equal(resolveSetupCompleted({ profile: {}, entries: [] }), true);
});

test("resolveSetupCompleted: explicit false/true kept; non-object is fresh → false", () => {
  assert.equal(resolveSetupCompleted({ setupCompleted: false }), false);
  assert.equal(resolveSetupCompleted({ setupCompleted: true }), true);
  assert.equal(resolveSetupCompleted({ setupCompleted: "yes" }), false);
  assert.equal(resolveSetupCompleted(null), false);
  assert.equal(resolveSetupCompleted(undefined), false);
});

test("resolveSetupCompleted: empty object is not an existing SavedState → false", () => {
  // 服务端 initialize/wipe 的 state 是 {}，不能按缺字段 grandfather 成已完成。
  assert.equal(resolveSetupCompleted({}), false);
});

test("normalizeTrainingDaysPerWeek accepts integers 0–7 only", () => {
  assert.equal(normalizeTrainingDaysPerWeek(0), 0);
  assert.equal(normalizeTrainingDaysPerWeek(7), 7);
  assert.equal(normalizeTrainingDaysPerWeek(3), 3);
  assert.equal(normalizeTrainingDaysPerWeek(-1), null);
  assert.equal(normalizeTrainingDaysPerWeek(8), null);
  assert.equal(normalizeTrainingDaysPerWeek(1.5), null);
  assert.equal(normalizeTrainingDaysPerWeek("3"), null);
  assert.equal(normalizeTrainingDaysPerWeek(undefined), null);
});

test("resolveTrainingDaysPerWeek reads from payload", () => {
  assert.equal(resolveTrainingDaysPerWeek({ trainingDaysPerWeek: 4 }), 4);
  assert.equal(resolveTrainingDaysPerWeek({}), null);
});

test("examplePlanLabel prefixes 示例方案", () => {
  assert.equal(examplePlanLabel("5 减脂 · 晚饭前训练"), "示例方案 · 5 减脂 · 晚饭前训练");
});
