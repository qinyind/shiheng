import test from "node:test";
import assert from "node:assert/strict";
import { formatDaySummary, type DaySummary } from "./daySummary.ts";
import {
  DEFAULT_HAPTIC_ENABLED,
  FEEDBACK_DISMISS_MS,
  formatLogFeedbackCopy,
  hapticEnableLabel,
  logFeedbackKind,
  logFeedbackLabel,
  resolveHapticEnabled,
} from "./logFeedback.ts";

function summary(kcalBand: DaySummary["kcalBand"]): DaySummary {
  return {
    recordedCount: 1,
    mealTotal: 4,
    unrecordedNames: ["早饭"],
    kcalBand,
    protein: "unmet",
    largestGapMealName: "早饭",
    action: { kind: "logMeal", mealName: "早饭" },
  };
}

test("DEFAULT_HAPTIC_ENABLED is on; dismiss is 2500ms", () => {
  assert.equal(DEFAULT_HAPTIC_ENABLED, true);
  assert.equal(FEEDBACK_DISMISS_MS, 2500);
});

test("resolveHapticEnabled missing/invalid → true (grandfather on)", () => {
  assert.equal(resolveHapticEnabled(undefined), true);
  assert.equal(resolveHapticEnabled(null), true);
  assert.equal(resolveHapticEnabled("yes"), true);
  assert.equal(resolveHapticEnabled(1), true);
  assert.equal(resolveHapticEnabled({}), true);
});

test("resolveHapticEnabled keeps explicit false and true", () => {
  assert.equal(resolveHapticEnabled(false), false);
  assert.equal(resolveHapticEnabled(true), true);
});

test("null after → logged (pending unfrozen)", () => {
  assert.equal(logFeedbackKind({ before: null, after: null }), "logged");
  assert.equal(logFeedbackKind({ before: summary("low"), after: null }), "logged");
});

test("null → inRange is enteredRange", () => {
  assert.equal(logFeedbackKind({ before: null, after: summary("inRange") }), "enteredRange");
});

test("low → inRange is enteredRange", () => {
  assert.equal(logFeedbackKind({ before: summary("low"), after: summary("inRange") }), "enteredRange");
});

test("already inRange stays logged", () => {
  assert.equal(logFeedbackKind({ before: summary("inRange"), after: summary("inRange") }), "logged");
});

test("low → high is logged (no celebrate overshoot)", () => {
  assert.equal(logFeedbackKind({ before: summary("low"), after: summary("high") }), "logged");
});

test("inRange → high is logged", () => {
  assert.equal(logFeedbackKind({ before: summary("inRange"), after: summary("high") }), "logged");
});

test("formatLogFeedbackCopy and labels lock chrome", () => {
  const copy = formatLogFeedbackCopy();
  assert.equal(copy.logged, "已记下");
  assert.equal(copy.enteredRange, "热量在合理区间");
  assert.equal(copy.enteredRange, formatDaySummary(summary("inRange")).kcal);
  assert.equal(copy.profileTitle, "触感反馈");
  assert.equal(copy.profileBody, "记餐成功时轻震一下");
  assert.equal(copy.webBanner, "触感只在 iPhone 和 Android 生效");
  assert.equal(logFeedbackLabel("logged"), "已记下");
  assert.equal(logFeedbackLabel("enteredRange"), "热量在合理区间");
  assert.equal(hapticEnableLabel(false), "开启触感反馈");
  assert.equal(hapticEnableLabel(true), "关闭触感反馈");
});
