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

  it("keeps boiled/steamed/ready-to-eat items at 0g oil even under heavy tier", () => {
    const boiled: EditableDraftItem[] = [
      {
        id: "chicken",
        name: "熟鸡胸肉",
        grams: 200,
        state: "cooked_boiled",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 0.75,
        porosityClass: "dense",
        basePer100g: { kcal: 157, proteinG: 31, carbsG: 0.5, fatG: 3.2 },
      },
      {
        id: "broc",
        name: "西兰花(焯水)",
        grams: 150,
        state: "cooked_boiled",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 0.92,
        porosityClass: "dense",
        basePer100g: { kcal: 35, proteinG: 2.8, carbsG: 6.6, fatG: 0.4 },
      },
    ];
    const light = calculateDraftNutrition(boiled, "light");
    const heavy = calculateDraftNutrition(boiled, "heavy");
    expect(light.absorbedOilG).toBe(0);
    expect(heavy.absorbedOilG).toBe(0);
    expect(heavy.totalKcal).toBe(light.totalKcal);
  });

  it("conservatively falls back to dense oil absorption for stir-fried items with legacy porosityClass none", () => {
    const legacyStirFry: EditableDraftItem[] = [
      {
        id: "beef",
        name: "牛肉（炒）",
        grams: 100,
        state: "cooked_stirfried",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 1,
        porosityClass: "none",
        basePer100g: { kcal: 200, proteinG: 20, carbsG: 2, fatG: 12 },
      },
      {
        id: "veg",
        name: "青椒",
        grams: 100,
        state: "cooked_stirfried",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 1,
        porosityClass: "none",
        basePer100g: { kcal: 22, proteinG: 1, carbsG: 4.6, fatG: 0.2 },
      },
    ];
    const light = calculateDraftNutrition(legacyStirFry, "light");
    const normal = calculateDraftNutrition(legacyStirFry, "normal");
    const heavy = calculateDraftNutrition(legacyStirFry, "heavy");
    expect(light.absorbedOilG).toBeLessThan(normal.absorbedOilG);
    expect(normal.absorbedOilG).toBeLessThan(heavy.absorbedOilG);
    expect(heavy.totalKcal).toBeGreaterThan(normal.totalKcal);
    expect(heavy.fatG).toBeGreaterThan(normal.fatG);
    expect(heavy.items[0].porosityClass).toBe("dense");
  });

  it("scales only the explicit AI cooking oil item across oil tiers without double-counting food items", () => {
    const itemsWithExplicitOil: EditableDraftItem[] = [
      {
        id: "beef",
        name: "瘦牛肉",
        grams: 100,
        state: "cooked_stirfried",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 0.7,
        porosityClass: "dense",
        basePer100g: { kcal: 161, proteinG: 30.4, carbsG: 0.3, fatG: 4.0 },
      },
      {
        id: "veg",
        name: "菜苔",
        grams: 150,
        state: "cooked_stirfried",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 0.85,
        porosityClass: "dense",
        basePer100g: { kcal: 23, proteinG: 1.8, carbsG: 3.6, fatG: 0.4 },
      },
      {
        id: "oil",
        name: "烹调油（估算）",
        grams: 16,
        state: "ready_to_eat",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 1,
        porosityClass: "none",
        basePer100g: { kcal: 900, proteinG: 0, carbsG: 0, fatG: 100 },
        oilAnchorGrams: 16,
        sourceLabel: "ai_oil_estimate",
      },
    ];
    const light = calculateDraftNutrition(itemsWithExplicitOil, "light");
    const rinsed = calculateDraftNutrition(itemsWithExplicitOil, "rinsed");
    const normal = calculateDraftNutrition(itemsWithExplicitOil, "normal");
    const heavy = calculateDraftNutrition(itemsWithExplicitOil, "heavy");

    expect(normal.absorbedOilG).toBe(16);
    expect(light.absorbedOilG).toBe(8); // round(16 * 0.5)
    expect(rinsed.absorbedOilG).toBe(10); // round(16 * 0.65)
    expect(heavy.absorbedOilG).toBe(22); // round(16 * 1.35)
    expect(heavy.items[0].absorbedOilG).toBe(0);
    expect(heavy.items[1].absorbedOilG).toBe(0);
    expect(heavy.items[1].fatG).toBe(0.6); // veg keeps pure oil-free base fat
    expect(heavy.items[2].grams).toBe(22);
    expect(heavy.fatG).toBe(Math.round(4.0 + 0.6 + 22));
  });
});
