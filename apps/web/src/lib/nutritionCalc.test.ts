import { describe, expect, it } from "vitest";
import {
  calculateDraftNutrition,
  formatOilNote,
  mapDomainOilToChoice,
  mapOilChoiceToDomain,
  type EditableDraftItem,
} from "./nutritionCalc";

const SAMPLE_ITEMS: EditableDraftItem[] = [
  {
    id: "rice",
    name: "熟米饭",
    grams: 140,
    state: "cooked_steamed",
    weightBasis: "edible",
    ediblePct: 100,
    yieldFactor: 2.35,
    porosityClass: "none",
    basePer100g: { kcal: 116, proteinG: 2.6, carbsG: 25.9, fatG: 0.3 },
  },
  {
    id: "pork",
    name: "猪瘦肉丝",
    grams: 95,
    state: "cooked_stirfried",
    weightBasis: "edible",
    ediblePct: 100,
    yieldFactor: 0.7,
    porosityClass: "dense",
    basePer100g: { kcal: 245, proteinG: 32.4, carbsG: 1.6, fatG: 7.4 },
  },
  {
    id: "pepper",
    name: "青椒丝",
    grams: 60,
    state: "cooked_stirfried",
    weightBasis: "edible",
    ediblePct: 100,
    yieldFactor: 0.85,
    porosityClass: "medium",
    basePer100g: { kcal: 158, proteinG: 2.7, carbsG: 43.7, fatG: 0.5 },
  },
];

describe("nutritionCalc", () => {
  it("maps 4-way UI oil choice cleanly to domain { oilTier, rinsed }", () => {
    expect(mapOilChoiceToDomain("light")).toEqual({ oilTier: "light", rinsed: false });
    expect(mapOilChoiceToDomain("normal")).toEqual({ oilTier: "normal", rinsed: false });
    expect(mapOilChoiceToDomain("heavy")).toEqual({ oilTier: "heavy", rinsed: false });
    expect(mapOilChoiceToDomain("rinsed")).toEqual({ oilTier: "normal", rinsed: true });
    expect(mapDomainOilToChoice("normal", true)).toBe("rinsed");
  });

  it("recalculates calories and absorbed oil monotonically across light < rinsed < normal < heavy", () => {
    const light = calculateDraftNutrition(SAMPLE_ITEMS, "light");
    const rinsed = calculateDraftNutrition(SAMPLE_ITEMS, "rinsed");
    const normal = calculateDraftNutrition(SAMPLE_ITEMS, "normal");
    const heavy = calculateDraftNutrition(SAMPLE_ITEMS, "heavy");

    expect(light.absorbedOilG).toBeLessThan(rinsed.absorbedOilG);
    expect(rinsed.absorbedOilG).toBeLessThan(normal.absorbedOilG);
    expect(normal.absorbedOilG).toBeLessThan(heavy.absorbedOilG);
    expect(light.totalKcal).toBeLessThan(normal.totalKcal);
    expect(normal.totalKcal).toBeLessThan(heavy.totalKcal);
    expect(heavy.fatG).toBeGreaterThan(light.fatG);
  });

  it("formats human-friendly oil explanation note", () => {
    expect(formatOilNote("heavy", 21, 189)).toContain("含估算烹调油 21g (+189 kcal)");
    expect(formatOilNote("rinsed", 9, 81)).toContain("已过水去油，约 9g (+81 kcal)");
  });
});
