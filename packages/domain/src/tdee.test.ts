import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shiftDate } from "./dates.ts";
import {
  BASE_DAMPING_LAMBDA,
  calibrateAdaptiveTdee,
  computeWeightTrendSeries,
  HALVED_DAMPING_LAMBDA,
  summarizeLatestWeightFluctuation,
  TREND_EMA_ALPHA,
} from "./tdee.ts";
import type { DailyIntakeRecord, RawWeightSample } from "./tdee.ts";

describe("tdee (20-day EMA trend weight, Winsorization, 14-day adaptive TDEE & 4 circuit breakers)", () => {
  it("computes 20-day EMA (alpha=2/21), linearly interpolates missing days, and Winsorizes >±2kg spikes", () => {
    assert.ok(Math.abs(TREND_EMA_ALPHA - 2 / 21) < 1e-12);

    const weights: RawWeightSample[] = [
      { date: "2026-04-01", weightKg: 75.0 },
      // 2026-04-02 missing -> linearly interpolated to 74.8
      { date: "2026-04-03", weightKg: 74.6 },
      // 2026-04-04 sudden +3.2 kg salty hotpot water spike -> Winsorized to prevEma + 2.0
      { date: "2026-04-04", weightKg: 78.2 },
    ];
    const series = computeWeightTrendSeries(weights);
    assert.equal(series.length, 4);
    assert.equal(series[0].emaWeightKg, 75.0);
    assert.equal(series[1].rawWeightKg, null);
    assert.equal(series[1].interpolated, true);
    assert.equal(series[3].winsorized, true);
    // Without Winsorization jump would be +0.31 kg; with +2.0 clamp raw step is 2*2/21 = +0.1905 kg (<= 0.20 rounded)
    assert.ok(Math.round((series[3].emaWeightKg - series[2].emaWeightKg) * 100) / 100 <= 0.2);

    const fluctuation = summarizeLatestWeightFluctuation(series);
    assert.ok(fluctuation !== null);
    assert.equal(fluctuation.likelyWaterRetention, true);
    assert.equal(fluctuation.status, "water_spike");
  });

  it("enforces Circuit Breaker 1: 14-day cold-start lock", () => {
    const start = "2026-04-01";
    const asOf = shiftDate(start, 10); // only 10 days tracked
    const weights: RawWeightSample[] = Array.from({ length: 11 }, (_, i) => ({
      date: shiftDate(start, i),
      weightKg: 75 - i * 0.05,
    }));
    const intakes: DailyIntakeRecord[] = Array.from({ length: 11 }, (_, i) => ({
      date: shiftDate(start, i),
      totalKcal: 2000,
      dayStatus: "complete",
    }));

    const res = calibrateAdaptiveTdee({
      asOfDate: asOf,
      trackingStartDate: start,
      currentTdeeKcal: 2500,
      weights,
      dailyIntakes: intakes,
    });
    assert.equal(res.updated, false);
    assert.equal(res.status, "cold_start");
    assert.ok(res.skipReasons.includes("COLD_START_LOCK"));
    assert.equal(res.recommendedTdeeKcal, 2500);
  });

  it("enforces Circuit Breaker 2: >=3 weigh-ins and >=5 complete meal days (excluding rough/skipped/feast)", () => {
    const start = "2026-03-01";
    const asOf = "2026-03-21"; // 20 days tracked
    // Only 2 weigh-ins in last 7 days
    const weights: RawWeightSample[] = [
      { date: "2026-03-05", weightKg: 75.0 },
      { date: "2026-03-16", weightKg: 74.5 },
      { date: "2026-03-20", weightKg: 74.4 },
    ];
    // 7 days logged, but 2 are 'feast' and 1 is 'rough' -> only 4 'complete' days (< 5)
    const intakes: DailyIntakeRecord[] = [
      { date: "2026-03-15", totalKcal: 2000, dayStatus: "complete" },
      { date: "2026-03-16", totalKcal: 2000, dayStatus: "complete" },
      { date: "2026-03-17", totalKcal: 2000, dayStatus: "complete" },
      { date: "2026-03-18", totalKcal: 2000, dayStatus: "complete" },
      { date: "2026-03-19", totalKcal: 1200, dayStatus: "rough" },
      { date: "2026-03-20", totalKcal: 3400, dayStatus: "feast" },
      { date: "2026-03-21", totalKcal: 3100, dayStatus: "feast" },
    ];

    const res = calibrateAdaptiveTdee({
      asOfDate: asOf,
      trackingStartDate: start,
      currentTdeeKcal: 2500,
      weights,
      dailyIntakes: intakes,
    });
    assert.equal(res.updated, false);
    assert.equal(res.status, "locked");
    assert.ok(res.skipReasons.includes("INSUFFICIENT_WEIGHTS"));
    assert.ok(res.skipReasons.includes("INSUFFICIENT_COMPLETE_DAYS"));
    assert.equal(res.excludedDaysLast14d, 3);
  });

  it("updates TDEE with damping lambda=0.20, halves lambda to 0.10 on low-confidence/reset, and clamps weekly step", () => {
    const start = "2026-03-01";
    const asOf = "2026-03-29";
    // Steady loss of ~0.07 kg/day over 28 days while eating 2000 kcal -> true TDEE ~2539
    const weights: RawWeightSample[] = Array.from({ length: 29 }, (_, i) => ({
      date: shiftDate(start, i),
      weightKg: 76.0 - i * 0.06,
    }));
    const intakes: DailyIntakeRecord[] = Array.from({ length: 29 }, (_, i) => ({
      date: shiftDate(start, i),
      totalKcal: i === 25 ? 3800 : 2000, // feast day must be excluded from avg intake!
      dayStatus: i === 25 ? "feast" : "complete",
    }));

    // Case 1: Normal damping (0.20), currentTdee=2200 -> observed ~2460 -> delta ~+52 (not clamped)
    const normal = calibrateAdaptiveTdee({
      asOfDate: asOf,
      trackingStartDate: start,
      currentTdeeKcal: 2200,
      weights,
      dailyIntakes: intakes,
    });
    assert.equal(normal.updated, true);
    assert.equal(normal.dampingLambda, BASE_DAMPING_LAMBDA);
    assert.equal(normal.dampingHalved, false);
    assert.ok(normal.weeklyDeltaKcal > 0 && normal.weeklyDeltaKcal <= 77); // 3.5% of 2200 = 77

    // Case 2: Weekly clamp ±min(100, 3.5%): currentTdee=2000 -> 3.5% = 70 kcal max!
    // Force huge discrepancy by setting currentTdee=3200
    const clampedDown = calibrateAdaptiveTdee({
      asOfDate: asOf,
      trackingStartDate: start,
      currentTdeeKcal: 3200,
      weights,
      dailyIntakes: intakes,
    });
    assert.equal(clampedDown.updated, true);
    assert.equal(clampedDown.clamped, true);
    assert.equal(clampedDown.weeklyDeltaKcal, -100); // min(100, 3200*0.035=112) = 100

    // Case 3: Damping halved when within 14 days of goal change/feast reset OR lowConfidenceKcalShare > 40%
    const halvedByReset = calibrateAdaptiveTdee({
      asOfDate: asOf,
      trackingStartDate: start,
      currentTdeeKcal: 2200,
      weights,
      dailyIntakes: intakes,
      lastGoalChangeOrResetDate: "2026-03-22",
    });
    assert.equal(halvedByReset.dampingLambda, HALVED_DAMPING_LAMBDA);
    assert.equal(halvedByReset.dampingHalved, true);
    assert.ok(halvedByReset.weeklyDeltaKcal < normal.weeklyDeltaKcal);

    const lowConfIntakes = intakes.map((d) => ({ ...d, lowConfidenceKcal: d.totalKcal * 0.55 }));
    const halvedByLowConf = calibrateAdaptiveTdee({
      asOfDate: asOf,
      trackingStartDate: start,
      currentTdeeKcal: 2200,
      weights,
      dailyIntakes: lowConfIntakes,
    });
    assert.equal(halvedByLowConf.dampingLambda, HALVED_DAMPING_LAMBDA);
    assert.equal(halvedByLowConf.dampingHalved, true);
  });

  it("handles empty weights, water drops, steady trends, and insufficient 14-day window endpoints", () => {
    assert.deepEqual(computeWeightTrendSeries([]), []);
    assert.equal(summarizeLatestWeightFluctuation([]), null);

    const dropSeries = computeWeightTrendSeries([
      { date: "2026-04-01", weightKg: 75.0 },
      { date: "2026-04-02", weightKg: 73.9 },
    ]);
    const dropFluct = summarizeLatestWeightFluctuation(dropSeries);
    assert.equal(dropFluct?.status, "water_drop");

    const steadySeries = computeWeightTrendSeries([
      { date: "2026-04-01", weightKg: 75.0 },
      { date: "2026-04-02", weightKg: 74.9 },
    ]);
    assert.equal(summarizeLatestWeightFluctuation(steadySeries)?.status, "steady");

    // 20 days since tracking start, enough recent 7d weights & intakes, but weight log only started 5 days ago (no 14d start point)
    const missingWindowStart = calibrateAdaptiveTdee({
      asOfDate: "2026-03-21",
      trackingStartDate: "2026-03-01",
      currentTdeeKcal: 2400,
      weights: [
        { date: "2026-03-17", weightKg: 74.8 },
        { date: "2026-03-19", weightKg: 74.7 },
        { date: "2026-03-21", weightKg: 74.6 },
      ],
      dailyIntakes: Array.from({ length: 6 }, (_, i) => ({
        date: shiftDate("2026-03-16", i),
        totalKcal: 2000,
        dayStatus: "complete" as const,
      })),
    });
    assert.equal(missingWindowStart.updated, false);
    assert.equal(missingWindowStart.skipReason, "INSUFFICIENT_WINDOW_DATA");
  });

  it("bounds span to maxSpanDays and finishes in linear time even with extreme historical or future dates", () => {
    const startMs = Date.now();
    const series = computeWeightTrendSeries(
      [
        { date: "0001-01-01", weightKg: 80.0 },
        { date: "2026-12-20", weightKg: 74.0 },
        { date: "2026-12-26", weightKg: 73.4 },
        { date: "9999-12-31", weightKg: 60.0 },
      ],
      { asOfDate: "2026-12-26", maxSpanDays: 199 },
    );
    const elapsedMs = Date.now() - startMs;

    assert.equal(series.length, 200);
    assert.equal(series[0].date, shiftDate("2026-12-26", -199));
    assert.equal(series[series.length - 1].date, "2026-12-26");
    assert.equal(series[series.length - 1].rawWeightKg, 73.4);
    assert.ok(elapsedMs < 200, `Expected bounded execution (<200ms), got ${elapsedMs}ms`);
  });

  it("preserves 20-day EMA parity with 180-day warm-up buffer over long histories", () => {
    const start = "2025-01-01";
    const totalDays = 365;
    const weights: RawWeightSample[] = Array.from({ length: totalDays }, (_, i) => ({
      date: shiftDate(start, i),
      weightKg: 82 - i * 0.02 + Math.sin(i / 5) * 0.3,
    }));
    const asOfDate = shiftDate(start, totalDays - 1);

    const full = computeWeightTrendSeries(weights, { asOfDate, maxSpanDays: 500 });
    const bounded = computeWeightTrendSeries(weights, { asOfDate, maxSpanDays: 19 + 180 });

    const fullTail = full.slice(-20);
    const boundedTail = bounded.slice(-20);
    assert.equal(boundedTail.length, 20);
    for (let i = 0; i < 20; i++) {
      assert.equal(boundedTail[i].date, fullTail[i].date);
      assert.equal(boundedTail[i].emaWeightKg, fullTail[i].emaWeightKg);
      assert.equal(boundedTail[i].rawWeightKg, fullTail[i].rawWeightKg);
      assert.equal(boundedTail[i].winsorized, fullTail[i].winsorized);
      assert.equal(boundedTail[i].interpolated, fullTail[i].interpolated);
    }
  });
});
