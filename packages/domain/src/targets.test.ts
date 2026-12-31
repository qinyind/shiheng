import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UserProfile } from "./contracts.ts";
import {
  calculateBmr,
  calculateColdStartTdee,
  calculateDailyTargets,
  estimateFfmKg,
  resolveGoalRatePct,
} from "./targets.ts";

describe("targets (BMR equations, cold-start TDEE, flexible training/rest split)", () => {
  const baseMale: UserProfile = {
    sex: "male",
    age: 28,
    heightCm: 178,
    weightKg: 75,
    bodyFatPct: 16,
    activityLevel: "moderate",
    goal: "cut",
    goalRatePct: -20,
    bmrFormula: "mifflin_st_jeor",
    trainingDayCarbSplit: true,
    trainingDaysPerWeek: 4,
    timezone: "Asia/Shanghai",
    onboardingCompleted: true,
  };

  it("computes Mifflin-St Jeor, Tinsley (2019) 24.8*BW+10, and Katch-McArdle accurately", () => {
    // Mifflin male: 10*75 + 6.25*178 - 5*28 + 5 = 750 + 1112.5 - 140 + 5 = 1727.5 -> 1728
    const mifflin = calculateBmr({ ...baseMale, bmrFormula: "mifflin_st_jeor" });
    assert.equal(mifflin.bmrKcal, 1728);
    assert.equal(mifflin.usedFormula, "mifflin_st_jeor");

    // Tinsley (2019) body-weight resistance-trained: 24.8 * 75 + 10 = 1870
    const tinsley = calculateBmr({ ...baseMale, bmrFormula: "tinsley_bw" });
    assert.equal(tinsley.bmrKcal, 1870);
    assert.equal(tinsley.usedFormula, "tinsley_bw");

    // Katch-McArdle with 16% body fat: FFM = 63 kg -> 370 + 21.6 * 63 = 1730.8 -> 1731
    const katch = calculateBmr({ ...baseMale, bmrFormula: "katch_mcardle", bodyFatPct: 16 });
    assert.equal(katch.bmrKcal, 1731);
    assert.equal(katch.usedFormula, "katch_mcardle");
    assert.equal(katch.fellBackToMifflin, false);

    // Katch-McArdle without bodyFatPct falls back safely to Mifflin-St Jeor
    const katchFallback = calculateBmr({
      ...baseMale,
      bmrFormula: "katch_mcardle",
      bodyFatPct: null,
    });
    assert.equal(katchFallback.usedFormula, "mifflin_st_jeor");
    assert.equal(katchFallback.fellBackToMifflin, true);
  });

  it("estimates FFM via Boer (1984) when bodyFatPct is absent", () => {
    const ffmMale = estimateFfmKg("male", 75, 178, null);
    assert.equal(ffmMale.source, "boer_1984");
    assert.ok(ffmMale.ffmKg > 55 && ffmMale.ffmKg < 65);

    const ffmFemale = estimateFfmKg("female", 55, 165, null);
    assert.equal(ffmFemale.source, "boer_1984");
    assert.ok(ffmFemale.ffmKg > 38 && ffmFemale.ffmKg < 48);
  });

  it("clamps goalRatePct within scientific cut (-25..-5 incl. mild recomposition), maintain (0), gain (+5..+15) bounds", () => {
    assert.equal(resolveGoalRatePct("cut", -35), -25);
    assert.equal(resolveGoalRatePct("cut", -2), -5);
    assert.equal(resolveGoalRatePct("cut", -10), -10);
    assert.equal(resolveGoalRatePct("cut", undefined), -20);
    assert.equal(resolveGoalRatePct("maintain", 10), 0);
    assert.equal(resolveGoalRatePct("gain", 25), 15);
    assert.equal(resolveGoalRatePct("gain", 2), 5);
  });

  it("conserves weekly calorie budget across training/rest carb split and respects IOC calorie floor", () => {
    const res = calculateDailyTargets({ profile: baseMale, dayType: "training" });
    const cold = calculateColdStartTdee(baseMale);
    assert.equal(cold.tdeeKcal, 2678); // 1728 * 1.55 = 2678.4
    assert.ok(res.trainingTarget.kcal > res.restTarget.kcal);
    assert.equal(res.trainingTarget.proteinG, res.restTarget.proteinG);
    assert.ok(res.trainingTarget.carbsG > res.restTarget.carbsG);
    assert.ok(res.restTarget.kcal >= res.restTarget.minKcal);

    // Weekly conservation check: 4 * train + 3 * rest ~= 7 * avg
    const weeklySplit = 4 * res.trainingTarget.kcal + 3 * res.restTarget.kcal;
    const weeklyAvg = 7 * res.averageTarget.kcal;
    assert.ok(
      Math.abs(weeklySplit - weeklyAvg) <= 10,
      `Weekly diff too large: ${weeklySplit} vs ${weeklyAvg}`,
    );

    // Flexible guidance never bans pre-workout protein
    const lunchGuide = res.flexibleMealGuidance.find((s) => s.slot === "lunch");
    assert.ok(lunchGuide && lunchGuide.proteinG >= 30);
  });

  it("never pushes female cutting calories below IOC REDs / BMR / 1200 floor", () => {
    const smallFemale: UserProfile = {
      sex: "female",
      age: 26,
      heightCm: 162,
      weightKg: 52,
      bodyFatPct: 22,
      activityLevel: "sedentary",
      goal: "cut",
      goalRatePct: -25,
      bmrFormula: "mifflin_st_jeor",
      trainingDayCarbSplit: true,
      trainingDaysPerWeek: 3,
      timezone: "Asia/Shanghai",
      onboardingCompleted: true,
    };
    const res = calculateDailyTargets({ profile: smallFemale, dayType: "rest" });
    // FFM = 52 * 0.78 = 40.56 -> IOC 30 * 40.56 = 1217; BMR = 1241.5 -> floor = 1242
    assert.ok(res.selectedTarget.kcal >= res.selectedTarget.minKcal);
    assert.ok(res.selectedTarget.kcal >= 1200);
    assert.ok(res.selectedTarget.proteinG >= Math.ceil(52 * 1.8));
    assert.ok(
      res.selectedTarget.fatG >= Math.ceil(Math.max(52 * 0.6, (res.selectedTarget.kcal * 0.2) / 9)),
    );
  });
});
