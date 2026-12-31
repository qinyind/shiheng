import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UserProfile } from "./contracts.ts";
import {
  buildRemediationPreview,
  calculateEffectiveExerciseOffset,
  computeSafetyFloors,
  evaluateProteinRescue,
  isFatAboveEmergencyFloor,
  MAX_EXERCISE_OFFSET_KCAL,
  PONTZER_NET_EFFECTIVENESS,
  resolveGoalProteinFloor,
} from "./remediation.ts";

describe("remediation (IOC REDs / ISSN / ACSM+Pontzer safety engine)", () => {
  const maleCut: UserProfile = {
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

  it("hardcodes 4 unbreakable physiological safety floors for male and female", () => {
    const maleFloors = computeSafetyFloors({ profile: maleCut, dailyTargetKcal: 2150 });
    // FFM = 63kg -> EA floor = 63*25 = 1575; BMR = 1728; clinical = 1500 -> minKcal = 1728
    assert.equal(maleFloors.minKcal, 1728);
    assert.equal(maleFloors.minProteinG, Math.ceil(75 * 1.8)); // 135g
    assert.equal(maleFloors.minFatRegularG, Math.ceil(Math.max(75 * 0.6, (2150 * 0.2) / 9))); // 48g
    assert.equal(maleFloors.minFatEmergencyG, Math.ceil(75 * 0.5)); // 38g
    assert.equal(maleFloors.maxDailyDeductionKcal, 300); // min(2150*0.15=322, 300) = 300
    assert.equal(isFatAboveEmergencyFloor(38, 75), true);
    assert.equal(isFatAboveEmergencyFloor(35, 75), false);

    // Female with 20% body fat, 58kg -> FFM = 46.4 -> IOC 30*46.4 = 1392 > BMR ~1319 > 1200
    const femaleFloors = computeSafetyFloors({
      profile: {
        sex: "female",
        age: 27,
        heightCm: 165,
        weightKg: 58,
        bodyFatPct: 20,
        bmrFormula: "mifflin_st_jeor",
        goal: "maintain",
      },
      dailyTargetKcal: 1800,
    });
    assert.equal(femaleFloors.eaFloorKcal, Math.ceil(46.4 * 30)); // 1392
    assert.equal(femaleFloors.minKcal, 1392);
    assert.equal(femaleFloors.minProteinG, Math.ceil(58 * 1.6)); // 93g
    assert.equal(femaleFloors.maxDailyDeductionKcal, Math.floor(1800 * 0.15)); // 270 < 300
  });

  it("generates 3 options (A flip_page recommended, B gentle_spread, C eat_move_combo) and writes off excess", () => {
    // Huge 1800 kcal hotpot feast: max absorbable in 4 days is 4 * 300 = 1200 -> 600 must be written off!
    const preview = buildRemediationPreview({
      triggerDate: "2026-04-12",
      profile: maleCut,
      dailyTargetKcal: 2150,
      excessKcal: 1800,
      proteinDeficitG: 10,
    });

    assert.equal(preview.options.length, 3);
    const [optA, optB, optC] = preview.options;

    // Option A: recommended flip page
    assert.equal(optA.code, "A");
    assert.equal(optA.key, "flip_page");
    assert.equal(optA.recommended, true);
    assert.equal(optA.dailyDeltaKcal, 0);
    assert.equal(optA.writtenOffKcal, 1800);

    // Option B: 4-day gentle spread capped at 300 kcal/day, remainder written off
    assert.equal(optB.code, "B");
    assert.equal(optB.key, "gentle_spread");
    assert.equal(optB.spreadDays, 4);
    assert.equal(optB.dailyDeltaKcal, -300);
    assert.equal(optB.totalDeductedKcal, 1200);
    assert.equal(optB.writtenOffKcal, 600);
    assert.equal(optB.floorHit, true);
    assert.equal(optB.dailyAdjustments.length, 4);
    assert.equal(optB.dailyAdjustments[0].date, "2026-04-13");
    for (const day of optB.dailyAdjustments) {
      assert.ok(day.targetKcal >= preview.safetyFloors.minKcal);
      assert.ok(day.targetProteinG >= preview.safetyFloors.minProteinG);
      assert.ok(day.targetFatG >= preview.safetyFloors.minFatRegularG);
    }

    // Option C: eat+move combo with ACSM*0.72 exercise offset <= 300
    assert.equal(optC.code, "C");
    assert.equal(optC.key, "eat_move_combo");
    assert.ok(optC.exerciseNetKcal > 0 && optC.exerciseNetKcal <= MAX_EXERCISE_OFFSET_KCAL);
    assert.ok(optC.writtenOffKcal > 0);
    assert.equal(optC.dailyAdjustments[0].exerciseKcalNet, optC.exerciseNetKcal);
  });

  it("computes ACSM net MET (minus 1 MET) * 0.72 Pontzer factor and caps single session at 300 kcal", () => {
    // Brisk walk 4.3 MET -> net 3.3 MET * 75kg * 0.75h = 185.625 -> * 0.72 = 134 kcal
    const walk = calculateEffectiveExerciseOffset({
      activityKey: "brisk_walk",
      weightKg: 75,
      durationMinutes: 45,
    });
    assert.equal(walk.compensationFactor, PONTZER_NET_EFFECTIVENESS);
    assert.equal(walk.netKcal, Math.round(3.3 * 75 * 0.75));
    assert.equal(walk.effectiveKcal, Math.round(walk.netKcal * 0.72));

    // Extreme 120-min jog should still hard-cap at 300 kcal
    const extreme = calculateEffectiveExerciseOffset({
      activityKey: "easy_jog",
      weightKg: 90,
      durationMinutes: 120,
    });
    assert.equal(extreme.effectiveKcal, MAX_EXERCISE_OFFSET_KCAL);
  });

  it("triggers protein rescue ONLY when deficit > 15g and suppresses it when calories are heavily exceeded", () => {
    const smallGap = evaluateProteinRescue({
      proteinDeficitG: 14,
      remainingKcal: 300,
      excessKcal: 0,
    });
    assert.equal(smallGap.triggered, false);

    const realGap = evaluateProteinRescue({
      proteinDeficitG: 28,
      remainingKcal: 260,
      excessKcal: 0,
    });
    assert.equal(realGap.triggered, true);
    assert.equal(realGap.suggestions.length, 3);
    assert.ok(realGap.suggestions[0].proteinG >= 15);

    const doubleOverrunGuard = evaluateProteinRescue({
      proteinDeficitG: 30,
      remainingKcal: -450,
      excessKcal: 450,
    });
    assert.equal(doubleOverrunGuard.triggered, false);
    assert.equal(doubleOverrunGuard.suppressedForCalorieSafety, true);
  });

  it("adapts spreadDays for small/medium excesses and protects targets already at calorie floor", () => {
    const small = buildRemediationPreview({
      triggerDate: "2026-04-12",
      profile: maleCut,
      dailyTargetKcal: 2150,
      excessKcal: 260,
    });
    assert.equal(small.options[1].spreadDays, 2);
    assert.equal(small.options[1].writtenOffKcal, 0);

    const medium = buildRemediationPreview({
      triggerDate: "2026-04-12",
      profile: maleCut,
      dailyTargetKcal: 2150,
      excessKcal: 540,
    });
    assert.equal(medium.options[1].spreadDays, 3);
    assert.equal(medium.options[1].dailyDeltaKcal, -180);

    // Target already equal to calorie floor -> 0 food cut allowed
    const atFloor = buildRemediationPreview({
      triggerDate: "2026-04-12",
      profile: maleCut,
      dailyTargetKcal: 1728,
      excessKcal: 400,
    });
    assert.equal(atFloor.safetyFloors.safeDailyDeductionKcal, 0);
    assert.equal(atFloor.options[1].dailyDeltaKcal, 0);
    assert.equal(atFloor.options[1].writtenOffKcal, 400);

    assert.equal(resolveGoalProteinFloor(75, "cut"), 135);
    assert.equal(resolveGoalProteinFloor(75, "gain"), 120);
  });
});
