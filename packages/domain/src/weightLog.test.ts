import test from "node:test";
import assert from "node:assert/strict";
import {
  WEIGHT_MA_WINDOW_DAYS,
  formatWeightCopy,
  hasWeighInThisIsoWeek,
  latestWeightLog,
  movingAverageKg,
  profileWeightAfterDelete,
  profileWeightAfterWeighIn,
  removeWeightLog,
  resolveDeletedWeightDates,
  resolveWeightLogs,
  shouldAskWeighIn,
  upsertWeightLog,
  weighAskLabel,
  weightTrendLabel,
  type WeightLog,
} from "./weightLog.ts";

const log = (dateKey: string, kg: number, source: WeightLog["source"] = "manual"): WeightLog => ({
  dateKey,
  kg,
  source,
});

const SUN = "2026-08-16"; // ISO week Mon 2026-08-10 .. Sun 2026-08-16
const MON = "2026-08-10";
const NEXT_MON = "2026-08-17";

test("WEIGHT_MA_WINDOW_DAYS is 7", () => {
  assert.equal(WEIGHT_MA_WINDOW_DAYS, 7);
});

test("resolveWeightLogs missing/invalid → []", () => {
  assert.deepEqual(resolveWeightLogs(undefined), []);
  assert.deepEqual(resolveWeightLogs(null), []);
  assert.deepEqual(resolveWeightLogs("logs"), []);
  assert.deepEqual(resolveWeightLogs({}), []);
  assert.deepEqual(resolveWeightLogs(1), []);
});

test("resolveWeightLogs drops invalid rows, last same-day wins, sorts by dateKey", () => {
  const resolved = resolveWeightLogs([
    { dateKey: SUN, kg: 74, source: "manual" },
    { dateKey: "nope", kg: 70, source: "manual" },
    { dateKey: MON, kg: 72, source: "import" },
    { dateKey: SUN, kg: 73.5, source: "manual" },
    { dateKey: MON, kg: 29, source: "manual" },
    { dateKey: MON, kg: 301, source: "manual" },
    { dateKey: "2026-08-11", kg: "73", source: "manual" },
    { dateKey: "2026-08-12", kg: 73, source: "scale" },
    { dateKey: "2026-08-13" },
    null,
  ]);
  assert.deepEqual(resolved, [log(MON, 72, "import"), log(SUN, 73.5)]);
});

test("resolveWeightLogs missing source → manual", () => {
  assert.deepEqual(resolveWeightLogs([{ dateKey: SUN, kg: 73 }]), [log(SUN, 73, "manual")]);
});

test("resolveDeletedWeightDates unique valid dateKeys", () => {
  assert.deepEqual(resolveDeletedWeightDates(undefined), []);
  assert.deepEqual(resolveDeletedWeightDates(["nope", SUN, MON, SUN, 1]), [SUN, MON]);
});

test("upsertWeightLog replaces same day and keeps sort", () => {
  const next = upsertWeightLog([log(SUN, 74), log(MON, 72)], log(SUN, 73.2));
  assert.deepEqual(next, [log(MON, 72), log(SUN, 73.2)]);
});

test("removeWeightLog drops that day only", () => {
  assert.deepEqual(removeWeightLog([log(MON, 72), log(SUN, 74)], SUN), [log(MON, 72)]);
  assert.deepEqual(removeWeightLog([log(SUN, 74)], "2026-08-11"), [log(SUN, 74)]);
});

test("latestWeightLog is max dateKey", () => {
  assert.equal(latestWeightLog([]), null);
  assert.deepEqual(latestWeightLog([log(SUN, 74), log(MON, 72)]), log(SUN, 74));
});

test("hasWeighInThisIsoWeek uses Mon–Sun of the given date", () => {
  assert.equal(hasWeighInThisIsoWeek([log(MON, 72)], SUN), true);
  assert.equal(hasWeighInThisIsoWeek([log(SUN, 74)], MON), true);
  assert.equal(hasWeighInThisIsoWeek([log(SUN, 74)], NEXT_MON), false);
  assert.equal(hasWeighInThisIsoWeek([], SUN), false);
});

test("shouldAskWeighIn only for completed today with no week log and not dismissed", () => {
  const base = { setupCompleted: true, selectedDate: SUN, today: SUN, logs: [] as WeightLog[], dismissedDate: null as string | null };
  assert.equal(shouldAskWeighIn(base), true);
  assert.equal(shouldAskWeighIn({ ...base, setupCompleted: false }), false);
  assert.equal(shouldAskWeighIn({ ...base, selectedDate: MON }), false);
  assert.equal(shouldAskWeighIn({ ...base, logs: [log(MON, 72)] }), false);
  assert.equal(shouldAskWeighIn({ ...base, dismissedDate: SUN }), false);
  assert.equal(shouldAskWeighIn({ ...base, dismissedDate: MON }), true);
});

test("Sunday weigh-in does not cover next Monday", () => {
  assert.equal(
    shouldAskWeighIn({
      setupCompleted: true,
      selectedDate: NEXT_MON,
      today: NEXT_MON,
      logs: [log(SUN, 74)],
      dismissedDate: null,
    }),
    true,
  );
});

test("movingAverageKg needs 2 points inside the 7-day window", () => {
  assert.equal(movingAverageKg([], SUN), null);
  assert.equal(movingAverageKg([log(SUN, 74)], SUN), null);
  assert.equal(movingAverageKg([log(MON, 72), log(SUN, 74)], SUN), 73);
  assert.equal(movingAverageKg([log("2026-08-09", 70), log(SUN, 74)], SUN), null);
  assert.equal(movingAverageKg([log(MON, 72), log("2026-08-12", 76), log(SUN, 74)], SUN), 74);
});

test("profileWeightAfterWeighIn only follows the latest date", () => {
  const afterLatest = [log(MON, 72), log(SUN, 75)];
  assert.equal(profileWeightAfterWeighIn(afterLatest, log(SUN, 75), 73), 75);
  const afterBackfill = [log(MON, 70), log(SUN, 74)];
  assert.equal(profileWeightAfterWeighIn(afterBackfill, log(MON, 70), 80), 80);
});

test("profileWeightAfterDelete falls back to new latest, keeps current when empty", () => {
  assert.equal(profileWeightAfterDelete([log(MON, 72)], 80), 72);
  assert.equal(profileWeightAfterDelete([], 80), 80);
});

test("formatWeightCopy and labels lock chrome", () => {
  const copy = formatWeightCopy();
  assert.equal(copy.askTitle, "记一下体重");
  assert.equal(copy.askBody, "本周还没称体重");
  assert.equal(copy.save, "记下体重");
  assert.equal(copy.later, "稍后再说");
  assert.equal(copy.kgLabel, "体重");
  assert.equal(copy.kgA11y, "本次体重");
  assert.equal(copy.trendSparse, "称重不足，暂无均线");
  assert.equal(copy.emptyTitle, "还没有称重记录");
  assert.equal(copy.emptyBody, "每周称一次，用来看趋势，不影响记餐。");
  assert.equal(copy.sectionTitle, "体重");
  assert.equal(copy.logEntry, "记体重");
  assert.equal(copy.deleteTitle, "删除这条称重？");
  assert.equal(copy.deleteConfirm, "删除");
  assert.equal(copy.cancel, "取消");
  assert.equal(copy.saveA11y, "记下体重");
  assert.equal(copy.laterA11y, "稍后再说记体重");
  assert.equal(weighAskLabel(), "记一下体重");
  assert.equal(weightTrendLabel(null), "称重不足，暂无均线");
  assert.equal(weightTrendLabel(73.25), "近 7 日均 73.3 kg");
});
