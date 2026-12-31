import test from "node:test";
import assert from "node:assert/strict";

import * as domain from "@diet/domain";
import * as serverNutrition from "../services/server/src/nutritionDomain.mjs";
import * as serverPhase2 from "../services/server/src/phase2Domain.mjs";
import * as webCalc from "../apps/web/src/lib/nutritionCalc.ts";
import * as webPreview from "../apps/web/src/lib/targetPreview.ts";
import * as webWeek from "../apps/web/src/lib/weekUtils.ts";

test("Parity 1: Yield factors and raw/edible gram conversions match across @diet/domain, server, and web", () => {
  assert.ok(domain.YIELD_FACTOR_TABLE.length >= 20);
  for (const domainEntry of domain.YIELD_FACTOR_TABLE) {
    for (const state of domainEntry.cookingStates) {
      const lookedUp = domain.lookupYieldFactor(domainEntry.yieldCategory, state);
      const serverRow = serverNutrition.SEED_YIELD_FACTORS.find(
        (row) => row.category === domainEntry.yieldCategory && row.toState === state,
      );
      assert.ok(lookedUp, `domain lookupYieldFactor missing ${domainEntry.yieldCategory}/${state}`);
      assert.ok(
        serverRow,
        `server SEED_YIELD_FACTORS missing ${domainEntry.yieldCategory}/${state}`,
      );
      assert.equal(
        serverRow.yieldFactor,
        lookedUp.yieldFactor,
        `server yield factor mismatch for ${domainEntry.yieldCategory}/${state}`,
      );
    }
  }

  for (const domainEntry of domain.YIELD_FACTOR_TABLE.slice(0, 6)) {
    const state = domainEntry.cookingStates[0];
    const category = domainEntry.yieldCategory;
    const domainEdible = domain.toEdibleGrams(180, "as_purchased", 80);
    const domainRaw = domain.toRawEquivalentGrams(domainEdible, domainEntry.yieldFactor);
    const webDraft = webCalc.calculateDraftNutrition(
      [
        {
          id: `item-${category}`,
          name: category,
          grams: 180,
          state,
          weightBasis: "as_purchased",
          ediblePct: 80,
          yieldFactor: domainEntry.yieldFactor,
          porosityClass: "none",
          basePer100g: { kcal: 100, proteinG: 10, carbsG: 10, fatG: 2 },
        },
      ],
      "normal",
    );
    assert.equal(webDraft.items[0].rawEquivG, Math.round(domainRaw));
  }
});

test("Parity 2: Baked-oil gating and 2D oil absorption matrix match across @diet/domain, server, and web", () => {
  // Dry-baked potato/chicken without oil brushing must yield 0g oil across all 3 layers.
  const domainDryBake = domain.calculateAbsorbedOil({
    rawGrams: 200,
    method: "cooked_baked",
    porosityClass: "sponge",
    oilTier: "normal",
    rinsed: false,
    brushedOilOnBake: false,
  });
  const serverDryBake = serverNutrition.calculateAbsorbedOil({
    rawEquivGrams: 200,
    state: "cooked_baked",
    porosityClass: "sponge",
    oilTier: "normal",
    rinsed: false,
    brushedOilOnBake: false,
  });
  const webDryBake = webCalc.calculateDraftNutrition(
    [
      {
        id: "dry-bake",
        name: "烤鸡胸",
        grams: 200,
        state: "cooked_baked",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 1,
        porosityClass: "sponge",
        brushedOilOnBake: false,
        basePer100g: { kcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 },
      },
    ],
    "normal",
  );
  assert.equal(domainDryBake.absorbedOilG, 0);
  assert.equal(serverDryBake.absorbedOilG, 0);
  assert.equal(webDryBake.absorbedOilG, 0);

  // Brushed-oil bake must produce identical positive oil across all 3 layers.
  const domainBrushedBake = domain.calculateAbsorbedOil({
    rawGrams: 200,
    method: "cooked_baked",
    porosityClass: "sponge",
    oilTier: "normal",
    rinsed: false,
    brushedOilOnBake: true,
  });
  const serverBrushedBake = serverNutrition.calculateAbsorbedOil({
    rawEquivGrams: 200,
    state: "cooked_baked",
    porosityClass: "sponge",
    oilTier: "normal",
    rinsed: false,
    brushedOilOnBake: true,
  });
  const webBrushedBake = webCalc.calculateDraftNutrition(
    [
      {
        id: "brushed-bake",
        name: "刷油烤鸡胸",
        grams: 200,
        state: "cooked_baked",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 1,
        porosityClass: "sponge",
        brushedOilOnBake: true,
        basePer100g: { kcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 },
      },
    ],
    "normal",
  );
  assert.ok(domainBrushedBake.absorbedOilG > 0);
  assert.equal(serverBrushedBake.absorbedOilG, domainBrushedBake.absorbedOilG);
  assert.equal(webBrushedBake.absorbedOilG, domainBrushedBake.absorbedOilG);

  // Stir-fry heavy oil with rinse multiplier (0.65x) and 20% cap must match across all 3 layers.
  for (const [state, porosityClass, oilChoice, oilTier, rinsed] of [
    ["cooked_stirfried", "sponge", "heavy", "heavy", false],
    ["cooked_stirfried", "sponge", "rinsed", "normal", true],
    ["cooked_fried", "medium", "normal", "normal", false],
  ]) {
    const d = domain.calculateAbsorbedOil({
      rawGrams: 150,
      method: state,
      porosityClass,
      oilTier,
      rinsed,
    });
    const s = serverNutrition.calculateAbsorbedOil({
      rawEquivGrams: 150,
      state,
      porosityClass,
      oilTier,
      rinsed,
    });
    const w = webCalc.calculateDraftNutrition(
      [
        {
          id: `oil-${state}-${oilChoice}`,
          name: "测试食材",
          grams: 150,
          state,
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 1,
          porosityClass,
          basePer100g: { kcal: 100, proteinG: 10, carbsG: 10, fatG: 2 },
        },
      ],
      oilChoice,
    );
    assert.equal(
      s.absorbedOilG,
      domain.round(d.absorbedOilG, 1),
      `server oil mismatch for ${state}/${porosityClass}/${oilChoice}`,
    );
    assert.equal(
      w.items[0].absorbedOilG,
      domain.round(d.absorbedOilG, 1),
      `web oil mismatch for ${state}/${porosityClass}/${oilChoice}`,
    );
  }
});

test("Parity 3: GB 28050 dietary fiber 8 kJ/g factor matches between @diet/domain and server", () => {
  // High-fiber packaged biscuit (100g): P=6g (102 kJ), C=25g (425 kJ), F=2g (74 kJ), Fiber=30g (240 kJ) => 841 kJ.
  // Without 8 kJ/g fiber energy, calculated energy would be 601 kJ (28.5% deviation -> false block).
  const label = {
    basis: "per_100g",
    declaredEnergy: 841,
    energyUnit: "kJ",
    proteinG: 6,
    carbsG: 25,
    fatG: 2,
    fiberG: 30,
  };

  const domainCheck = domain.verifyGb28050Label(label);
  const serverCheck = serverNutrition.verifyGb28050Label(label);

  assert.equal(domainCheck.blocked, false);
  assert.equal(serverCheck.blocked, false);
  assert.equal(serverCheck.per100g.kcal, domainCheck.per100g.kcal);
  assert.equal(serverCheck.atwaterCheck.declaredKcal, domainCheck.atwaterCheck.declaredKcal);
  assert.equal(serverCheck.atwaterCheck.calculatedKcal, domainCheck.atwaterCheck.calculatedKcal);
  assert.equal(serverCheck.atwaterCheck.deviationPct, domainCheck.atwaterCheck.deviationPct);
});

test("Parity 4: Boer (1984) FFM and IOC REDs calorie floor match across @diet/domain, server, and web", () => {
  const femaleProfile = {
    sex: "female",
    age: 28,
    heightCm: 168,
    weightKg: 55,
    bodyFatPct: null,
    activityLevel: "moderate",
    goal: "cut",
    goalRatePct: -15,
    bmrFormula: "mifflin_st_jeor",
    trainingDayCarbSplit: false,
    proteinGPerKg: 1.8,
    fatGPerKg: 0.8,
    currentTdeeKcal: null,
  };

  const domainTargets = domain.calculateDailyTargets({ profile: femaleProfile, dayType: "rest" });
  const domainBmr = domain.calculateBmr(femaleProfile);
  const domainTdee = domain.calculateColdStartTdee(femaleProfile);
  const domainFfm = domain.estimateFfmKg(
    femaleProfile.sex,
    femaleProfile.weightKg,
    femaleProfile.heightCm,
    femaleProfile.bodyFatPct,
  );
  const domainFloor = domain.computeBaseCalorieFloor(
    femaleProfile.sex,
    domainBmr.bmrKcal,
    domainFfm.ffmKg,
  );
  const serverTargets = serverNutrition.calculateDailyTargets(femaleProfile, { dayType: "rest" });
  const serverFloors = serverNutrition.calculateSafetyFloors(femaleProfile, serverTargets.kcal);
  const webTargets = webPreview.estimatePreviewTargets(femaleProfile);

  // 55 kg / 168 cm female: Boer FFM = 0.252*55 + 0.473*168 - 48.3 = 45.024 kg -> ceil(30 * 45.024) = 1351 kcal
  assert.equal(domainFloor, 1351);
  assert.equal(serverFloors.minKcal, 1351);
  assert.equal(webTargets.minKcal, 1351);
  assert.equal(serverFloors.bmrKcal, domainBmr.bmrKcal);
  assert.equal(webTargets.bmrKcal, domainBmr.bmrKcal);
  assert.equal(serverTargets.tdeeKcal, domainTdee.tdeeKcal);
  assert.equal(webTargets.tdeeKcal, domainTdee.tdeeKcal);
  assert.equal(domainTargets.averageTarget.kcal, serverTargets.baseKcal);
  assert.equal(webTargets.baseKcal, domainTargets.averageTarget.kcal);
});

test("Parity 5: 14-day adaptive TDEE calibration window matches between @diet/domain and server", () => {
  const profile = {
    sex: "male",
    age: 30,
    heightCm: 178,
    weightKg: 75,
    bodyFatPct: null,
    activityLevel: "moderate",
    goal: "cut",
    goalRatePct: 0.5,
    bmrFormula: "mifflin_st_jeor",
    trainingDayCarbSplit: true,
    proteinGPerKg: 1.8,
    fatGPerKg: 0.8,
    currentTdeeKcal: 2400,
  };

  const startDate = "2026-03-01";
  const weights = [];
  const dailyIntakes = [];
  const dailyCaloriesByDate = new Map();
  const dayStatusesByDate = new Map();
  const lowConfidenceKcalByDate = new Map();

  for (let i = 0; i < 21; i += 1) {
    const date = domain.shiftDate(startDate, i);
    const weightKg = Number((75.0 - i * 0.08).toFixed(2));
    weights.push({ date, weightKg });
    dailyIntakes.push({
      date,
      totalKcal: 1950,
      dayStatus: "complete",
      lowConfidenceKcal: 0,
    });
    dailyCaloriesByDate.set(date, 1950);
    dayStatusesByDate.set(date, { dayStatus: "complete" });
    lowConfidenceKcalByDate.set(date, 0);
  }

  const today = domain.shiftDate(startDate, 20);
  const domainCal = domain.calibrateAdaptiveTdee({
    asOfDate: today,
    trackingStartDate: startDate,
    currentTdeeKcal: 2400,
    weights,
    dailyIntakes,
  });

  const serverTrend = serverNutrition.calculateTrendAndCalibration({
    profile,
    weightLogs: weights.map((s) => ({ logDate: s.date, weightKg: s.weightKg })),
    dailyCaloriesByDate,
    dayStatusesByDate,
    lowConfidenceKcalByDate,
    todayDate: today,
    days: 30,
  });

  assert.equal(domainCal.status, "active");
  assert.equal(serverTrend.calibration.status, "calibrated");
  assert.equal(
    domain.normalizeTdeeCalibrationStatus(serverTrend.calibration.status),
    domainCal.status,
  );
  assert.equal(serverTrend.calibration.observedTdeeKcal, domainCal.observedTdeeKcal);
  assert.equal(serverTrend.calibration.recommendedTdeeKcal, domainCal.recommendedTdeeKcal);
  assert.equal(serverTrend.calibration.weeklyDeltaKcal, domainCal.weeklyDeltaKcal);
});

test("Parity 6: Evergreen chain catalog (32 canonical items) and legacy chain_mcd_* adapter match", () => {
  assert.equal(domain.EVERGREEN_CHAIN_ITEMS.length, 32);
  assert.equal(serverPhase2.EVERGREEN_CHAIN_ITEMS.length, domain.EVERGREEN_CHAIN_ITEMS.length);

  const domainMcd = domain.findEvergreenChainItemById("chain-mcd-grilled-chicken-nosauce");
  const serverMcd = serverPhase2.findEvergreenChainItemById("chain_mcd_01");
  const legacyMockMcd = domain.findEvergreenChainItemById("chain-mcd-1");

  assert.ok(domainMcd);
  assert.deepEqual(serverMcd, domainMcd);
  assert.deepEqual(legacyMockMcd, domainMcd);
  assert.equal(domainMcd.grams, 185);
  assert.equal(domainMcd.kcal, 368);
  assert.equal(domainMcd.proteinG, 26);
  assert.equal(domainMcd.carbsG, 38);
  assert.equal(domainMcd.fatG, 12);

  const serverMatched = serverPhase2.matchChainItems("麦当劳", "西式快餐");
  const domainMatched = domain.matchEvergreenChainItems("麦当劳", "西式快餐").slice(0, 4);
  assert.deepEqual(serverMatched, domainMatched);
});

test("Parity 7: Contract enum adapters and ISO week helpers match across @diet/domain, server, and web", () => {
  // FoodSource adapter
  assert.equal(domain.normalizeFoodSource("cfct"), "cfct6");
  assert.equal(domain.normalizeFoodSource("cfct6"), "cfct6");
  assert.equal(domain.normalizeFoodSource("user_custom"), "personal");

  // DailyTarget.source adapter
  assert.equal(domain.normalizeTargetSource("calibrated"), "adaptive");
  assert.equal(domain.normalizeTargetSource("adaptive"), "adaptive");
  assert.equal(domain.normalizeTargetSource("cold_start"), "cold_start");

  // TdeeCalibrationStatus adapter
  assert.equal(domain.normalizeTdeeCalibrationStatus("cold_start_locked"), "cold_start");
  assert.equal(domain.normalizeTdeeCalibrationStatus("insufficient_data"), "locked");
  assert.equal(domain.normalizeTdeeCalibrationStatus("early_check"), "active");
  assert.equal(domain.normalizeTdeeCalibrationStatus("calibrated"), "active");

  // ISO week helpers across domain, server, web
  const sampleDates = ["2026-04-01", "2026-04-05", "2026-04-06", "2026-12-31"];
  for (const date of sampleDates) {
    assert.equal(serverPhase2.getMondayOfWeek(date), domain.isoWeekStart(date));
    assert.equal(webWeek.getWeekStartIsoDate(date), domain.isoWeekStart(date));
    assert.equal(serverPhase2.getIsoWeekday(date), domain.isoWeekday(date));
    assert.equal(serverPhase2.getIsoWeekKey(date), domain.isoWeekKey(date));
    assert.deepEqual(
      webWeek.getWeekDates(domain.isoWeekStart(date)),
      domain.isoWeekDates(domain.isoWeekStart(date)),
    );
  }
});
