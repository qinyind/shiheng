import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  calculateAbsorbedOil,
  getBaseOilAbsorptionRate,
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
      const res = calculateAbsorbedOil({ rawGrams: 200, porosityClass: "sponge", method, oilTier: "heavy" });
      assert.equal(res.absorbedOilG, 0);
      assert.equal(res.addedKcal, 0);
    }
  });

  it("matches exact 4 base stir-fry rates (0%, 4.5%, 10%, 20%)", () => {
    assert.deepEqual(STIRFRY_BASE_OIL_RATES, {
      none: 0,
      dense: 0.045,
      medium: 0.1,
      sponge: 0.2,
    });
    assert.deepEqual(OIL_TIER_MULTIPLIERS, { light: 0.5, normal: 1.0, heavy: 1.6 });
    assert.equal(RINSED_OIL_MULTIPLIER, 0.65);

    // 200g raw lean meat (dense, 4.5%) normal stir-fry -> 9g oil -> 81 kcal
    const lean = calculateAbsorbedOil({
      rawGrams: 200,
      porosityClass: "dense",
      method: "cooked_stirfried",
      oilTier: "normal",
    });
    assert.equal(lean.absorbedOilG, 9);
    assert.equal(lean.addedFatG, 9);
    assert.equal(lean.addedKcal, 9 * OIL_KCAL_PER_GRAM);

    // 150g raw eggplant (sponge, 20%) heavy stir-fry -> 150 * 0.20 * 1.6 = 48g oil -> 432 kcal
    const eggplantHeavy = calculateAbsorbedOil({
      rawGrams: 150,
      porosityClass: "sponge",
      method: "cooked_stirfried",
      oilTier: "heavy",
    });
    assert.equal(eggplantHeavy.absorbedOilG, 48);
    assert.equal(eggplantHeavy.addedKcal, 432);
  });

  it("applies light (0.5x), heavy (1.6x), and rinsed (0.65x) multipliers including oilTier:'rinsed' alias", () => {
    const base = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "medium",
      method: "cooked_stirfried",
      oilTier: "normal",
    });
    assert.equal(base.absorbedOilG, 10);

    const light = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "medium",
      method: "cooked_stirfried",
      oilTier: "light",
    });
    assert.equal(light.absorbedOilG, 5);

    const rinsedAlias = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "medium",
      method: "cooked_stirfried",
      oilTier: "rinsed",
    });
    assert.equal(rinsedAlias.oilTier, "normal");
    assert.equal(rinsedAlias.rinsed, true);
    assert.equal(rinsedAlias.absorbedOilG, 6.5);

    const heavyRinsed = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "sponge",
      method: "cooked_stirfried",
      oilTier: "heavy",
      rinsed: true,
    });
    assert.equal(heavyRinsed.absorbedOilG, 20.8); // 100 * 0.2 * 1.6 * 0.65 = 20.8
  });

  it("handles deep-frying and oil-brushed baking properly and rejects negative grams", () => {
    const fried = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "dense",
      method: "cooked_fried",
      oilTier: "normal",
    });
    assert.equal(fried.absorbedOilG, 10);

    const brushedBake = calculateAbsorbedOil({
      rawGrams: 100,
      porosityClass: "medium",
      method: "cooked_baked",
      brushedOilOnBake: true,
    });
    assert.equal(brushedBake.absorbedOilG, 5);

    assert.throws(
      () => calculateAbsorbedOil({ rawGrams: -1, porosityClass: "dense", method: "cooked_stirfried" }),
      RangeError,
    );
  });
});
