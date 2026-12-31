import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BAKED_BASE_OIL_RATES,
  calculateAbsorbedOil,
  getBaseOilAbsorptionRate,
  MAX_OIL_ABSORPTION_RATE,
  OIL_KCAL_PER_GRAM,
  OIL_TIER_MULTIPLIERS,
  RINSED_OIL_MULTIPLIER,
  STIRFRY_BASE_OIL_RATES,
} from "./oilMatrix.ts";

describe("oilMatrix (2D oil absorption matrix)", () => {
  it("returns 0% for boiled, steamed, raw, dried, ready_to_eat, cold_dressed, and unbrushed bake", () => {
    for (const method of [
      "raw",
      "cooked_boiled",
      "cooked_steamed",
      "dried",
      "ready_to_eat",
      "cold_dressed",
      "cooked_baked",
    ] as const) {
      assert.equal(getBaseOilAbsorptionRate("sponge", method), 0);
      const res = calculateAbsorbedOil({
        rawGrams: 200,
        porosityClass: "sponge",
        method,
        oilTier: "heavy",
      });
      assert.equal(res.absorbedOilG, 0);
      assert.equal(res.addedKcal, 0);
    }
  });

  it("matches calibrated Bognár (2002) base stir-fry rates with 20% saturation cap", () => {
    assert.deepEqual(STIRFRY_BASE_OIL_RATES, {
      none: 0,
      dense: 0.035,
      medium: 0.07,
      sponge: 0.14,
    });
    assert.deepEqual(BAKED_BASE_OIL_RATES, {
      none: 0,
      dense: 0.015,
      medium: 0.03,
      sponge: 0.06,
    });
    assert.deepEqual(OIL_TIER_MULTIPLIERS, { light: 0.5, normal: 1.0, heavy: 1.35 });
    assert.equal(RINSED_OIL_MULTIPLIER, 0.65);
    assert.equal(MAX_OIL_ABSORPTION_RATE, 0.2);

    // 200g raw lean meat (dense, 3.5%) normal stir-fry -> 7g oil -> 63 kcal
    const lean = calculateAbsorbedOil({
      rawGrams: 200,
      porosityClass: "dense",
      method: "cooked_stirfried",
      oilTier: "normal",
    });
    assert.equal(lean.absorbedOilG, 7);
    assert.equal(lean.addedFatG, 7);
    assert.equal(lean.addedKcal, 7 * OIL_KCAL_PER_GRAM);

    // 150g raw eggplant (sponge, 14%) heavy stir-fry -> 150 * 0.14 * 1.35 = 28.35g oil -> 255.2 kcal
    const eggplantHeavy = calculateAbsorbedOil({
      rawGrams: 150,
      porosityClass: "sponge",
      method: "cooked_stirfried",
      oilTier: "heavy",
    });
    assert.equal(eggplantHeavy.absorbedOilG, 28.35);
    assert.equal(eggplantHeavy.addedKcal, 255.2);

    // Deep-fried sponge at heavy (0.18 * 1.35 = 0.243) is capped at MAX_OIL_ABSORPTION_RATE = 0.20
    const friedSpongeHeavy = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "sponge",
      method: "cooked_fried",
      oilTier: "heavy",
    });
    assert.equal(friedSpongeHeavy.absorbedOilG, 20);
  });

  it("applies light (0.5x), heavy (1.35x), and rinsed (0.65x) multipliers including oilTier:'rinsed' alias", () => {
    const base = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "medium",
      method: "cooked_stirfried",
      oilTier: "normal",
    });
    assert.equal(base.absorbedOilG, 7);

    const light = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "medium",
      method: "cooked_stirfried",
      oilTier: "light",
    });
    assert.equal(light.absorbedOilG, 3.5);

    const rinsedAlias = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "medium",
      method: "cooked_stirfried",
      oilTier: "rinsed",
    });
    assert.equal(rinsedAlias.oilTier, "normal");
    assert.equal(rinsedAlias.rinsed, true);
    assert.equal(rinsedAlias.absorbedOilG, 4.55);

    const heavyRinsed = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "sponge",
      method: "cooked_stirfried",
      oilTier: "heavy",
      rinsed: true,
    });
    assert.equal(heavyRinsed.absorbedOilG, 12.29); // 100 * 0.14 * 1.35 * 0.65 = 12.285 -> 12.29
  });

  it("handles deep-frying and oil-brushed baking properly and rejects negative grams", () => {
    const fried = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "dense",
      method: "cooked_fried",
      oilTier: "normal",
    });
    assert.equal(fried.absorbedOilG, 8);

    const brushedBake = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "medium",
      method: "cooked_baked",
      brushedOilOnBake: true,
    });
    assert.equal(brushedBake.absorbedOilG, 3);

    assert.throws(
      () =>
        calculateAbsorbedOil({ rawGrams: -1, porosityClass: "dense", method: "cooked_stirfried" }),
      RangeError,
    );
  });
});
