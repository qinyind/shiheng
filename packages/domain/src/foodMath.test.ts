import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CanonicalFood } from "./contracts.ts";
import { calculateMealItem, matchFoodStrictly, runPhysicalGates, sumMacros } from "./foodMath.ts";
import { loadCanonicalFoodSeed } from "./seedCatalog.ts";

describe("foodMath (strict state machine, yield+oil calc, 3 physical gates)", () => {
  const seed = loadCanonicalFoodSeed();

  it("never fuzzy-matches across incompatible raw/cooked states", () => {
    const onlyCookedRice: CanonicalFood[] = seed.filter((f) => f.id === "cfct6-rice-white-steamed");
    // Requesting raw rice when only cooked_steamed exists MUST fail with STATE_MISMATCH
    const rawLookup = matchFoodStrictly({ query: "白米饭", state: "raw", catalog: onlyCookedRice });
    assert.equal(rawLookup.matched, false);
    assert.equal(rawLookup.reason, "STATE_MISMATCH");

    // Requesting cooked_fried when only cooked_steamed exists MUST fail with STATE_MISMATCH
    const friedLookup = matchFoodStrictly({
      query: "白米饭",
      state: "cooked_fried",
      catalog: onlyCookedRice,
    });
    assert.equal(friedLookup.matched, false);
    assert.equal(friedLookup.reason, "STATE_MISMATCH");
  });

  it("bridges cooked request to raw canonical record via explicit Bognár/USDA Yield Factor + 2D oil matrix", () => {
    const onlyRawChicken: CanonicalFood[] = seed.filter((f) => f.id === "cfct6-chicken-breast-raw");
    // 150g cooked stir-fried chicken breast -> W_raw = 150 / 0.75 = 200g raw
    // Base raw chicken (200g): 236 kcal, 49.2g P, 3.8g F
    // Oil (200g raw * 0.035 dense * 1.0 normal): 7g fat -> +63 kcal
    const calc = calculateMealItem({
      name: "去皮鸡胸肉",
      grams: 150,
      state: "cooked_stirfried",
      oilTier: "normal",
      catalog: onlyRawChicken,
    });
    assert.equal(calc.provenance.conversionMode, "yield_converted");
    assert.equal(calc.provenance.yieldFactor, 0.75);
    assert.equal(calc.provenance.rawEquivGrams, 200);
    assert.equal(calc.provenance.absorbedOilG, 7);
    assert.equal(calc.provenance.oilAddedKcal, 63);
    assert.equal(calc.macros.proteinG, 49.2);
    assert.equal(calc.macros.fatG, 10.8); // 3.8 + 7
    assert.equal(calc.macros.kcal, 299); // 236 + 63
    assert.equal(calc.provenance.gateResult.passed, true);
  });

  it("handles as_purchased weightBasis using ediblePct without double-converting cooked direct matches", () => {
    // 200g whole boiled shrimp with shell (ediblePct: 55) -> 110g edible -> direct match
    const calc = calculateMealItem({
      name: "白灼基围虾带壳",
      grams: 200,
      state: "cooked_boiled",
      weightBasis: "as_purchased",
      catalog: seed,
    });
    assert.equal(calc.provenance.conversionMode, "direct");
    assert.equal(calc.provenance.edibleGrams, 110);
    assert.equal(calc.macros.kcal, 112.2); // 102 * 1.1
    assert.equal(calc.macros.proteinG, 24.6); // round(22.4 * 1.1, 1)
  });

  it("adjusts oil delta on already-cooked stir-fried foods without double-adding baseline oil", () => {
    // 200g 西红柿炒鸡蛋 (already cooked_stirfried, 115 kcal/100g -> 230 kcal at normal)
    const normal = calculateMealItem({
      name: "西红柿炒鸡蛋",
      grams: 200,
      state: "cooked_stirfried",
      oilTier: "normal",
      catalog: seed,
    });
    assert.equal(normal.macros.kcal, 230);

    const light = calculateMealItem({
      name: "西红柿炒鸡蛋",
      grams: 200,
      state: "cooked_stirfried",
      oilTier: "light",
      catalog: seed,
    });
    assert.ok(light.macros.kcal < normal.macros.kcal);

    const heavy = calculateMealItem({
      name: "西红柿炒鸡蛋",
      grams: 200,
      state: "cooked_stirfried",
      oilTier: "heavy",
      catalog: seed,
    });
    assert.ok(heavy.macros.kcal > normal.macros.kcal);

    const rinsed = calculateMealItem({
      name: "西红柿炒鸡蛋",
      grams: 200,
      state: "cooked_stirfried",
      oilTier: "rinsed",
      catalog: seed,
    });
    assert.equal(rinsed.provenance.rinsed, true);
    assert.ok(rinsed.macros.kcal < normal.macros.kcal);
  });

  it("enforces all 3 Physical Self-Check Gates: Atwater >15%, Density Envelope, Dual-Track >40%", () => {
    // Gate 1: Atwater deviation > 15%
    const g1 = runPhysicalGates({
      macros: { kcal: 500, proteinG: 20, carbsG: 30, fatG: 10 }, // expected 290 kcal
      edibleGrams: 200,
      state: "cooked_boiled",
    });
    assert.equal(g1.passed, false);
    assert.ok(g1.warnings.some((w) => w.code === "ATWATER_DEVIATION_OVER_15PCT"));
    assert.ok(g1.atwaterDeviationPct > 15);

    // Gate 2: Raw rice density (350 kcal/100g) mistakenly labeled as cooked_steamed grain (max 250)
    const g2 = runPhysicalGates({
      macros: { kcal: 350, proteinG: 7.5, carbsG: 78, fatG: 0.8 },
      edibleGrams: 100,
      category: "grain",
      state: "cooked_steamed",
    });
    assert.equal(g2.passed, false);
    assert.equal(g2.needsConfirmation, true);
    assert.ok(g2.warnings.some((w) => w.code === "DENSITY_OUT_OF_ENVELOPE"));

    // Gate 3: Dual-track divergence > 40% triggers needsConfirmation: true
    const g3 = runPhysicalGates({
      macros: { kcal: 232, proteinG: 5.2, carbsG: 51.8, fatG: 0.6 },
      edibleGrams: 200,
      category: "grain",
      state: "cooked_steamed",
      aiEstimateKcal: 480,
    });
    assert.equal(g3.needsConfirmation, true);
    assert.ok(g3.warnings.some((w) => w.code === "DUAL_TRACK_DIVERGENCE_OVER_40PCT"));
    assert.ok((g3.dualTrackDivergencePct ?? 0) > 40);
  });

  it("prefers Tier 0 personal/team food over Tier 1 CFCT and Tier 2 USDA and falls back safely on unknown", () => {
    const customChicken: CanonicalFood = {
      id: "team-chicken-custom",
      nameZh: "去皮鸡胸肉（生）",
      aliases: ["鸡胸肉"],
      category: "poultry",
      state: "raw",
      weightBasis: "edible",
      ediblePct: 100,
      porosityClass: "dense",
      source: "team",
      sourceTier: 0,
      per100g: { kcal: 112, proteinG: 23.5, carbsG: 0, fatG: 2.0 },
    };
    const match = matchFoodStrictly({
      query: "去皮鸡胸肉（生）",
      state: "raw",
      catalog: [...seed, customChicken],
    });
    assert.equal(match.food?.id, "team-chicken-custom");

    const fallback = calculateMealItem({
      name: "秘制神秘料理",
      grams: 200,
      state: "cooked_stirfried",
      catalog: seed,
      aiFallbackMacros: { kcal: 360, proteinG: 18, carbsG: 24, fatG: 21 },
    });
    assert.equal(fallback.provenance.conversionMode, "ai_fallback");
    assert.equal(fallback.provenance.gateResult.needsConfirmation, true);
  });

  it("sums macros accurately including optional fiber and sodium", () => {
    const total = sumMacros([
      { kcal: 116, proteinG: 2.6, carbsG: 25.9, fatG: 0.3, fiberG: 0.3 },
      { kcal: 158, proteinG: 32.1, carbsG: 0, fatG: 3.2, sodiumMg: 120 },
    ]);
    assert.equal(total.kcal, 274);
    assert.equal(total.proteinG, 34.7);
    assert.equal(total.fiberG, 0.3);
    assert.equal(total.sodiumMg, 120);
  });

  it("flags boiled/steamed dry-matter hydration mismatch via conservation of mass even without category", () => {
    const mismatch = runPhysicalGates({
      macros: { kcal: 350, proteinG: 11, carbsG: 72, fatG: 1.5 },
      edibleGrams: 100,
      state: "cooked_boiled",
    });
    assert.equal(mismatch.needsConfirmation, true);
    assert.ok(mismatch.warnings.some((w) => w.code === "DENSITY_OUT_OF_ENVELOPE"));

    const legitBoiled = runPhysicalGates({
      macros: { kcal: 120, proteinG: 4, carbsG: 25, fatG: 0.5 },
      edibleGrams: 100,
      state: "cooked_boiled",
    });
    assert.equal(legitBoiled.needsConfirmation, false);
  });
});
