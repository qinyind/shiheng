import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WeeklyInsightsResponseSchema } from "./contracts.ts";
import { shiftDate } from "./dates.ts";
import {
  buildWeeklyInsights,
  computeWeeklyAdherence,
  detectHiddenPatterns,
  type DailyInsightLog,
} from "./weeklyInsights.ts";

describe("weeklyInsights (flexible weekly adherence & deterministic 14d+ hidden pattern attribution)", () => {
  it("computes flexible 5/7 adherence without streak punishment and keeps feast days neutral", () => {
    const res = computeWeeklyAdherence({
      weekStartDate: "2026-04-06",
      asOfDate: "2026-04-12",
      days: [
        {
          date: "2026-04-06",
          consumedKcal: 1980,
          targetKcal: 2000,
          proteinG: 145,
          targetProteinG: 150,
        }, // green (-1%, 97%)
        {
          date: "2026-04-07",
          consumedKcal: 2220,
          targetKcal: 2000,
          proteinG: 130,
          targetProteinG: 150,
        }, // green (+11%, 86.7%)
        {
          date: "2026-04-08",
          consumedKcal: 1780,
          targetKcal: 2000,
          proteinG: 128,
          targetProteinG: 150,
        }, // green (-11%, 85.3%)
        {
          date: "2026-04-09",
          consumedKcal: 2050,
          targetKcal: 2000,
          proteinG: 155,
          targetProteinG: 150,
        }, // green
        {
          date: "2026-04-10",
          consumedKcal: 2850,
          targetKcal: 2000,
          proteinG: 120,
          targetProteinG: 150,
          dayStatus: "feast",
        }, // feast neutral
        {
          date: "2026-04-11",
          consumedKcal: 2010,
          targetKcal: 2000,
          proteinG: 140,
          targetProteinG: 150,
        }, // green
        {
          date: "2026-04-12",
          consumedKcal: 2400,
          targetKcal: 2000,
          proteinG: 100,
          targetProteinG: 150,
        }, // missed (+20%, 67%)
      ],
    });

    assert.equal(res.targetDays, 5);
    assert.equal(res.totalDays, 7);
    assert.equal(res.greenDays, 5);
    assert.equal(res.feastDays, 1);
    assert.equal(res.loggedDays, 7);
    assert.equal(res.achieved, true);
    assert.deepEqual(
      res.days.map((d) => d.weekday),
      [1, 2, 3, 4, 5, 6, 7],
    );
    assert.equal(res.days[4].status, "feast");
    assert.equal(res.days[6].status, "missed");

    // Empty 0-meal brand-new account (#46 #6)
    const empty = computeWeeklyAdherence({
      weekStartDate: "2026-04-06",
      asOfDate: "2026-04-08",
      days: [],
    });
    assert.equal(empty.loggedDays, 0);
    assert.equal(empty.greenDays, 0);
    assert.equal(empty.feastDays, 0);
    assert.equal(empty.achieved, false);
    assert.equal(empty.days[0].status, "unlogged");
    assert.equal(empty.days[3].status, "upcoming");

    // Protein < 85% misses even when kcal is exact
    const lowProt = computeWeeklyAdherence({
      weekStartDate: "2026-04-06",
      asOfDate: "2026-04-06",
      days: [
        {
          date: "2026-04-06",
          consumedKcal: 2000,
          targetKcal: 2000,
          proteinG: 120,
          targetProteinG: 150,
        },
      ], // 80% < 85%
    });
    assert.equal(lowProt.days[0].status, "missed");
    assert.equal(lowProt.greenDays, 0);

    // Future pre-booked feast day (e.g., today is Wed, Fri has eventType:"feast" with no meals yet)
    // must remain "upcoming" and NOT increment feastDays or relax effectiveTarget prematurely
    const midWeekWithFutureFeast = computeWeeklyAdherence({
      weekStartDate: "2026-04-06",
      asOfDate: "2026-04-08", // Wed
      days: [
        {
          date: "2026-04-06",
          consumedKcal: 2000,
          targetKcal: 2000,
          proteinG: 150,
          targetProteinG: 150,
        },
        {
          date: "2026-04-07",
          consumedKcal: 1980,
          targetKcal: 2000,
          proteinG: 145,
          targetProteinG: 150,
        },
        {
          date: "2026-04-08",
          consumedKcal: 2020,
          targetKcal: 2000,
          proteinG: 148,
          targetProteinG: 150,
        },
        {
          date: "2026-04-10", // Fri (future!)
          consumedKcal: 0,
          targetKcal: 2000,
          proteinG: 0,
          targetProteinG: 150,
          eventType: "feast",
          hasMeals: false,
        },
      ],
    });
    assert.equal(midWeekWithFutureFeast.days[4].status, "upcoming");
    assert.equal(midWeekWithFutureFeast.feastDays, 0);
    assert.equal(midWeekWithFutureFeast.greenDays, 3);
    assert.equal(midWeekWithFutureFeast.loggedDays, 3);
    assert.equal(midWeekWithFutureFeast.achieved, false);
    assert.doesNotMatch(midWeekWithFutureFeast.headline, /聚餐/);
  });

  it("enforces strict 14-day minimum gate and never fabricates patterns on <14 days", () => {
    const start = "2026-03-30";
    const logs13: DailyInsightLog[] = Array.from({ length: 13 }, (_, idx) => ({
      date: shiftDate(start, idx),
      consumedKcal: idx % 7 >= 4 ? 3200 : 1700,
      targetKcal: 2000,
      proteinG: 120,
      targetProteinG: 150,
      dayStatus: "complete",
      lowConfidenceKcal: 1500,
      lunchProteinG: 15,
      dinnerKcal: 1200,
      snackKcal: 400,
    }));

    const res13 = detectHiddenPatterns({
      asOfDate: shiftDate(start, 12),
      dailyLogs: logs13,
    });
    assert.equal(res13.status, "insufficient_data");
    assert.equal(res13.daysTracked, 13);
    assert.equal(res13.minRequiredDays, 14);
    assert.equal(res13.daysRemaining, 1);
    assert.deepEqual(res13.patterns, []);

    const res0 = detectHiddenPatterns({
      asOfDate: "2026-04-12",
      dailyLogs: [],
    });
    assert.equal(res0.status, "insufficient_data");
    assert.equal(res0.daysTracked, 0);
    assert.equal(res0.daysRemaining, 14);
    assert.deepEqual(res0.patterns, []);
  });

  it("detects weekend spillover, low-protein lunch -> evening overage (with >=3 sample gate), and high low-confidence share", () => {
    // 2026-03-30 is Monday; 14 days = 2026-03-30 .. 2026-04-12 (2 complete weeks)
    const start = "2026-03-30";
    const logs: DailyInsightLog[] = Array.from({ length: 14 }, (_, i) => {
      const date = shiftDate(start, i);
      const wd = (i % 7) + 1; // 1=Mon..7=Sun
      const isWeekend = wd >= 5;
      // 4 low-lunch-protein weekdays (Mon, Tue of both weeks -> 4 days >= 3) have evening overage
      // 4 adequate-lunch-protein weekdays (Wed, Thu of both weeks -> 4 days >= 3) stay calm at night
      const isLowLunchDay = wd === 1 || wd === 2;
      return {
        date,
        consumedKcal: isWeekend ? 2450 : 1750, // Mon-Thu deficit 250/day (1000/wk); Fri-Sun surplus 450/day (1350/wk -> 135% offset!)
        targetKcal: 2000,
        proteinG: isLowLunchDay ? 115 : 150,
        targetProteinG: 150,
        dayStatus: "complete",
        lowConfidenceKcal: 1050, // >40% of total intake
        lunchProteinG: isLowLunchDay ? 18 : 38,
        dinnerKcal: isLowLunchDay ? 800 : 520,
        snackKcal: isLowLunchDay ? 300 : 100, // low lunch evening = 1100/2000 = 55% > 48%; ok lunch evening = 620/2000 = 31%
      };
    });

    const analysis = detectHiddenPatterns({
      asOfDate: "2026-04-12",
      dailyLogs: logs,
      goal: "cut",
    });

    assert.equal(analysis.status, "ready");
    assert.equal(analysis.daysTracked, 14);
    assert.equal(analysis.daysRemaining, 0);

    const codes = analysis.patterns.map((p) => p.code);
    assert.ok(codes.includes("weekend_spillover"), `Expected weekend_spillover in ${codes}`);
    assert.ok(
      codes.includes("low_protein_lunch_evening_overage"),
      `Expected low_protein_lunch_evening_overage in ${codes}`,
    );
    assert.ok(
      codes.includes("high_low_confidence_share"),
      `Expected high_low_confidence_share in ${codes}`,
    );

    // Sample size gate: if only 2 days have low lunch protein (<3), pattern MUST NOT trigger
    const tooFewLowLunchLogs = logs.map((d, idx) => ({
      ...d,
      lunchProteinG: idx < 2 ? 18 : 38,
    }));
    const gatedAnalysis = detectHiddenPatterns({
      asOfDate: "2026-04-12",
      dailyLogs: tooFewLowLunchLogs,
      goal: "cut",
    });
    assert.equal(
      gatedAnalysis.patterns.some((p) => p.code === "low_protein_lunch_evening_overage"),
      false,
    );
  });

  it("detects fast loss (>1.0% BW/week) and 14-day weight plateau based on 20-day EMA", () => {
    const start = "2026-03-16"; // 28 days up to 2026-04-12 so EMA converges cleanly
    const asOfDate = "2026-04-12";
    const calmLogs: DailyInsightLog[] = Array.from({ length: 16 }, (_, i) => ({
      date: shiftDate("2026-03-28", i),
      consumedKcal: 1950,
      targetKcal: 2000,
      proteinG: 150,
      targetProteinG: 150,
      dayStatus: "complete",
      lowConfidenceKcal: 200,
    }));

    // Fast drop: 75 kg down to ~70.5 kg across 28 days so 14-day EMA drops > 1.5 kg (>1.0% BW/week)
    const fastWeights = Array.from({ length: 29 }, (_, i) => ({
      date: shiftDate(start, i),
      weightKg: Number((75.0 - i * 0.19).toFixed(2)),
    }));
    const fastAnalysis = detectHiddenPatterns({
      asOfDate,
      dailyLogs: calmLogs,
      weights: fastWeights,
      goal: "cut",
    });
    assert.equal(
      fastAnalysis.patterns.some((p) => p.code === "fast_loss_rate"),
      true,
    );

    // Plateau: flat 74.0 kg across 28 days during cut
    const flatWeights = Array.from({ length: 29 }, (_, i) => ({
      date: shiftDate(start, i),
      weightKg: 74.0 + (i % 2 === 0 ? 0.05 : -0.05),
    }));
    const plateauAnalysis = detectHiddenPatterns({
      asOfDate,
      dailyLogs: calmLogs,
      weights: flatWeights,
      goal: "cut",
    });
    assert.equal(
      plateauAnalysis.patterns.some((p) => p.code === "weight_plateau"),
      true,
    );

    // Maintain goal should NOT flag cut plateau
    const maintainAnalysis = detectHiddenPatterns({
      asOfDate,
      dailyLogs: calmLogs,
      weights: flatWeights,
      goal: "maintain",
    });
    assert.equal(
      maintainAnalysis.patterns.some((p) => p.code === "weight_plateau"),
      false,
    );
  });

  it("builds schema-valid WeeklyInsightsResponse for both new user and mature user", () => {
    const newUser = buildWeeklyInsights({
      date: "2026-04-12",
      weekDays: [],
      dailyLogs: [],
      dismissed: false,
    });
    assert.equal(WeeklyInsightsResponseSchema.safeParse(newUser).success, true);
    assert.equal(newUser.weekKey, "2026-W15");
    assert.equal(newUser.patternAnalysis.status, "insufficient_data");
    assert.equal(newUser.patternAnalysis.daysRemaining, 14);
    assert.equal(newUser.adherence.loggedDays, 0);
    assert.equal(newUser.adherence.achieved, false);

    const matureLogs: DailyInsightLog[] = Array.from({ length: 14 }, (_, i) => ({
      date: shiftDate("2026-03-30", i),
      consumedKcal: 1980,
      targetKcal: 2000,
      proteinG: 148,
      targetProteinG: 150,
      dayStatus: "complete",
      lowConfidenceKcal: 200,
    }));
    const mature = buildWeeklyInsights({
      date: "2026-04-12",
      weekDays: matureLogs.slice(7),
      dailyLogs: matureLogs,
      dismissed: true,
    });
    assert.equal(WeeklyInsightsResponseSchema.safeParse(mature).success, true);
    assert.equal(mature.dismissed, true);
    assert.equal(mature.adherence.achieved, true);
    assert.equal(mature.patternAnalysis.status, "ready");
    assert.ok(mature.summaryLines.length >= 2);
  });
});
