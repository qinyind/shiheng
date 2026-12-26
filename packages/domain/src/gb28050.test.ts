import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { KJ_PER_KCAL, verifyGb28050Label } from "./gb28050.ts";

describe("gb28050 (packaged nutrition label OCR self-check)", () => {
  it("converts explicit kJ per 100g to kcal via 4.184 and passes Atwater check", () => {
    // Pure milk per 100g: 274 kJ, P 3.2g, C 4.8g, F 3.6g
    // 17*3.2 + 17*4.8 + 37*3.6 = 54.4 + 81.6 + 133.2 = 269.2 kJ (~65.5 kcal)
    const res = verifyGb28050Label({
      basis: "per_100g",
      declaredEnergy: 274,
      energyUnit: "kJ",
      proteinG: 3.2,
      carbsG: 4.8,
      fatG: 3.6,
    });
    assert.equal(res.blocked, false);
    assert.equal(res.convertedFromKj, true);
    assert.equal(res.detectedUnit, "kJ");
    assert.equal(res.per100g.kcal, Math.round((274 / KJ_PER_KCAL) * 10) / 10);
    assert.equal(res.atwaterCheck.passed, true);
  });

  it("auto-detects kJ when unit is unknown or mistakenly OCRed as kcal", () => {
    // Oat bar: P 10g, C 60g, F 12g -> ~388 kcal / ~1634 kJ
    const unknownUnit = verifyGb28050Label({
      basis: "per_100g",
      declaredEnergy: 1630,
      energyUnit: "unknown",
      proteinG: 10,
      carbsG: 60,
      fatG: 12,
    });
    assert.equal(unknownUnit.blocked, false);
    assert.equal(unknownUnit.detectedUnit, "kJ");
    assert.equal(unknownUnit.convertedFromKj, true);
    assert.ok(unknownUnit.per100g.kcal > 380 && unknownUnit.per100g.kcal < 400);

    const misreadKcal = verifyGb28050Label({
      basis: "per_100g",
      declaredEnergy: 1630,
      energyUnit: "kcal",
      proteinG: 10,
      carbsG: 60,
      fatG: 12,
    });
    assert.equal(misreadKcal.blocked, false);
    assert.equal(misreadKcal.unitMismatchCorrected, true);
    assert.equal(misreadKcal.convertedFromKj, true);
  });

  it("normalizes per_serving labels to per_100g and blocks when servingSizeG is missing", () => {
    // Whey scoop 30g: 490 kJ, P 24g, C 2g, F 1.2g
    const res = verifyGb28050Label({
      basis: "per_serving",
      servingSizeG: 30,
      declaredEnergy: 490,
      energyUnit: "kJ",
      proteinG: 24,
      carbsG: 2,
      fatG: 1.2,
    });
    assert.equal(res.blocked, false);
    assert.equal(res.per100g.proteinG, 80);
    assert.equal(res.perServing?.proteinG, 24);
    assert.ok(res.per100g.kcal > 380 && res.per100g.kcal < 400);

    const missingServing = verifyGb28050Label({
      basis: "per_serving",
      servingSizeG: null,
      declaredEnergy: 490,
      energyUnit: "kJ",
      proteinG: 24,
      carbsG: 2,
      fatG: 1.2,
    });
    assert.equal(missingServing.blocked, true);
    assert.ok(missingServing.blockReasons.includes("MISSING_SERVING_SIZE"));
  });

  it("blocks OCR column shifts (macro sum > 105g) and >25% energy mismatch", () => {
    // OCR read sodium 540mg into fat column -> 540g fat!
    const shifted = verifyGb28050Label({
      basis: "per_100g",
      declaredEnergy: 600,
      energyUnit: "kJ",
      proteinG: 12,
      carbsG: 15,
      fatG: 120,
    });
    assert.equal(shifted.blocked, true);
    assert.ok(shifted.blockReasons.includes("POSSIBLE_COLUMN_SHIFT"));
    assert.ok(shifted.blockReasons.includes("MACRO_SUM_EXCEEDS_100G"));
    assert.ok(shifted.blockReason !== null);

    // Energy mismatch > 25% (e.g., missed digit: 100 kcal declared vs 400 kcal calculated)
    const mismatch = verifyGb28050Label({
      basis: "per_100g",
      declaredEnergy: 100,
      energyUnit: "kcal",
      proteinG: 20,
      carbsG: 50,
      fatG: 13.3,
    });
    assert.equal(mismatch.blocked, true);
    assert.ok(mismatch.blockReasons.includes("ENERGY_MISMATCH_OVER_25PCT"));
    assert.ok(mismatch.atwaterCheck.deviationPct > 25);
  });

  it("handles zero-calorie beverages and high-fiber labels cleanly, rejects negative numbers", () => {
    const zeroTea = verifyGb28050Label({
      basis: "per_100g",
      declaredEnergy: 0,
      energyUnit: "kJ",
      proteinG: 0,
      carbsG: 0,
      fatG: 0,
    });
    assert.equal(zeroTea.blocked, false);
    assert.equal(zeroTea.atwaterCheck.deviationPct, 0);

    const highFiber = verifyGb28050Label({
      basis: "per_100g",
      declaredEnergy: 1350, // 17*20 + 17*30 + 37*10 + 8*15 = 340+510+370+120 = 1340 kJ
      energyUnit: "kJ",
      proteinG: 20,
      carbsG: 30,
      fatG: 10,
      fiberG: 15,
    });
    assert.equal(highFiber.blocked, false);

    const neg = verifyGb28050Label({
      basis: "per_100g",
      declaredEnergy: -10,
      energyUnit: "kcal",
      proteinG: 5,
      carbsG: 5,
      fatG: 5,
    });
    assert.equal(neg.blocked, true);
    assert.ok(neg.blockReasons.includes("INVALID_NUMBER"));
  });
});
