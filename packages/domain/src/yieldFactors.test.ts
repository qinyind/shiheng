import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CFCT_EDIBLE_PCT_REFERENCE,
  listYieldCategories,
  lookupYieldFactor,
  toCookedEquivalentGrams,
  toEdibleGrams,
  toRawEquivalentGrams,
  YIELD_FACTOR_TABLE,
} from "./yieldFactors.ts";

describe("yieldFactors (Bognár 2002 / USDA Cooking Yields)", () => {
  it("covers 30-50 common Chinese and fitness food categories with authoritative sources", () => {
    assert.ok(
      YIELD_FACTOR_TABLE.length >= 40,
      `Expected >=40 entries, got ${YIELD_FACTOR_TABLE.length}`,
    );
    const categories = listYieldCategories();
    assert.ok(
      categories.length >= 30,
      `Expected >=30 unique yield categories, got ${categories.length}`,
    );
    for (const entry of YIELD_FACTOR_TABLE) {
      assert.ok(entry.yieldFactor > 0);
      assert.ok(entry.yieldFactor >= entry.minYield && entry.yieldFactor <= entry.maxYield);
      assert.ok(entry.source.length > 5);
    }
  });

  it("matches all mandatory spec yield factors", () => {
    assert.equal(lookupYieldFactor("rice_white", "cooked_steamed")?.yieldFactor, 2.35);
    assert.equal(lookupYieldFactor("noodles_dry", "cooked_boiled", "dried")?.yieldFactor, 2.6);
    assert.equal(lookupYieldFactor("poultry_breast_skinless", "cooked_boiled")?.yieldFactor, 0.75);
    assert.equal(lookupYieldFactor("beef_lean", "cooked_stirfried")?.yieldFactor, 0.7);
    assert.equal(lookupYieldFactor("beef_lean", "cooked_boiled")?.yieldFactor, 0.62);
    assert.equal(lookupYieldFactor("pork_lean", "cooked_stirfried")?.yieldFactor, 0.7);
    assert.equal(lookupYieldFactor("pork_lean", "cooked_boiled")?.yieldFactor, 0.62);
    assert.equal(lookupYieldFactor("fish", "cooked_steamed")?.yieldFactor, 0.8);
    assert.equal(lookupYieldFactor("shrimp", "cooked_boiled")?.yieldFactor, 0.8);
    assert.equal(lookupYieldFactor("vegetable_general", "cooked_stirfried")?.yieldFactor, 0.85);
    assert.equal(lookupYieldFactor("tuber", "cooked_steamed")?.yieldFactor, 0.95);
  });

  it("returns null instead of guessing when cooking state or baseState has no entry", () => {
    assert.equal(lookupYieldFactor("rice_white", "cooked_fried"), null);
    assert.equal(lookupYieldFactor("noodles_dry", "cooked_boiled", "raw"), null);
    assert.equal(lookupYieldFactor("unknown_category", "cooked_boiled"), null);
  });

  it("converts edible weight and raw/cooked equivalents accurately", () => {
    // 200g as-purchased bone-in chicken thigh (69% edible) -> 138g edible
    assert.equal(
      toEdibleGrams(200, "as_purchased", CFCT_EDIBLE_PCT_REFERENCE.chicken_thigh_bonein),
      138,
    );
    assert.equal(toEdibleGrams(200, "edible", 69), 200);

    // 235g steamed white rice -> 100g raw equivalent
    assert.equal(toRawEquivalentGrams(235, 2.35), 100);
    // 150g cooked chicken breast -> 200g raw equivalent
    assert.equal(toRawEquivalentGrams(150, 0.75), 200);
    // 100g raw beef -> 62g braised beef
    assert.equal(toCookedEquivalentGrams(100, 0.62), 62);
  });

  it("rejects invalid numerical arguments", () => {
    assert.throws(() => toEdibleGrams(-10, "edible", 100), RangeError);
    assert.throws(() => toEdibleGrams(100, "as_purchased", 0), RangeError);
    assert.throws(() => toEdibleGrams(100, "as_purchased", 120), RangeError);
    assert.throws(() => toRawEquivalentGrams(-1, 0.75), RangeError);
    assert.throws(() => toRawEquivalentGrams(100, 0), RangeError);
    assert.throws(() => toCookedEquivalentGrams(-5, 2.35), RangeError);
    assert.throws(() => toCookedEquivalentGrams(100, -1), RangeError);
  });
});
