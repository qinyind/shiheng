import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CanonicalFoodSchema } from "./contracts.ts";
import { runPhysicalGates } from "./foodMath.ts";
import { loadCanonicalFoodSeed, searchFoodCatalog, toFoodSearchItem } from "./seedCatalog.ts";

interface EtlModule {
  parseCsv: (content: string) => Record<string, string>[];
  runFoodCatalogEtl: (sources: {
    cfct6?: Record<string, unknown>[];
    tfda?: Record<string, unknown>[];
    usdaFoundation?: Record<string, unknown>[];
    usdaSrLegacy?: Record<string, unknown>[];
  }) => {
    items: Array<{ nameZh: string; state: string; per100g: { kcal: number } }>;
    report: {
      totalInput: number;
      acceptedCount: number;
      dedupedCount: number;
      rejectedCount: number;
    };
  };
}

describe("canonical-foods-seed.json & seedCatalog", () => {
  const seed = loadCanonicalFoodSeed();

  it("contains at least 100 unique, schema-valid Chinese & fitness foods", () => {
    assert.ok(seed.length >= 100, `Expected >=100 foods in seed, got ${seed.length}`);
    const ids = new Set<string>();
    for (const item of seed) {
      assert.equal(ids.has(item.id), false, `Duplicate food id: ${item.id}`);
      ids.add(item.id);
      const parsed = CanonicalFoodSchema.safeParse(item);
      assert.equal(parsed.success, true, `Invalid schema for ${item.id}`);
    }
  });

  it("passes Atwater conservation (<=15%) and category energy-density envelope on EVERY seed entry", () => {
    const failures: string[] = [];
    for (const item of seed) {
      const gate = runPhysicalGates({
        macros: item.per100g,
        edibleGrams: 100,
        category: item.category,
        state: item.state,
      });
      if (!gate.passed) {
        failures.push(
          `${item.id} (${item.nameZh}, ${item.state}): ${gate.warnings.map((w) => w.message).join("; ")}`,
        );
      }
    }
    assert.deepEqual(failures, [], `Seed catalog physical check failures:\n${failures.join("\n")}`);
  });

  it("maintains strict raw-vs-cooked physical consistency (no raw/cooked kcal mixups)", () => {
    const byId = new Map(seed.map((f) => [f.id, f]));
    // Raw white rice ~346 vs steamed rice ~116 (water uptake > 2x)
    assert.ok(byId.get("cfct6-rice-white-raw")!.per100g.kcal > 320);
    assert.ok(byId.get("cfct6-rice-white-steamed")!.per100g.kcal < 160);
    // Dry noodles ~352 vs boiled noodles ~135
    assert.ok(byId.get("cfct6-noodles-dry")!.per100g.kcal > 320);
    assert.ok(byId.get("cfct6-noodles-boiled")!.per100g.kcal < 160);
    // Raw chicken breast ~118 vs boiled chicken breast ~158 (water loss)
    assert.ok(
      byId.get("usda-chicken-breast-boiled")!.per100g.kcal >
        byId.get("cfct6-chicken-breast-raw")!.per100g.kcal,
    );
    // Raw beef shank ~118 vs braised beef shank ~188 (water loss)
    assert.ok(
      byId.get("cfct6-beef-shank-braised")!.per100g.kcal >
        byId.get("cfct6-beef-shank-raw")!.per100g.kcal,
    );
  });

  it("searches with strict state filter and Tier 0 > Tier 1 > Tier 2 ranking", () => {
    const rawOnly = searchFoodCatalog({ catalog: seed, query: "鸡胸", state: "raw" });
    assert.ok(rawOnly.length >= 1);
    assert.ok(rawOnly.every((f) => f.state === "raw"));

    const projected = toFoodSearchItem(rawOnly[0]);
    assert.equal(projected.kcalPer100g, rawOnly[0].per100g.kcal);
    assert.equal(projected.yieldFactor, 0.75);

    const tiered = searchFoodCatalog({
      catalog: [
        ...seed,
        {
          id: "personal-rice-1",
          nameZh: "白大米（生）",
          aliases: ["大米"],
          category: "grain",
          state: "raw",
          weightBasis: "edible",
          ediblePct: 100,
          porosityClass: "none",
          source: "personal",
          sourceTier: 0,
          per100g: { kcal: 345, proteinG: 7.5, carbsG: 77.5, fatG: 0.7 },
        },
      ],
      query: "白大米",
      state: "raw",
    });
    assert.equal(tiered[0].source, "personal");
    assert.equal(tiered[0].sourceTier, 0);
  });
});

describe("scripts/import-food-catalog.mjs ETL", () => {
  it("imports CFCT6, TFDA, and USDA sources, converts kJ->kcal, rejects Atwater anomalies, and preserves distinct states", async () => {
    const etlUrl = new URL("../../../scripts/import-food-catalog.mjs", import.meta.url).href;
    const { parseCsv, runFoodCatalogEtl } = (await import(etlUrl)) as EtlModule;
    const cfctCsv = [
      "foodCode,foodName,energyKJ,protein,CHO,fat,edible",
      "01-01,白大米（生）,1448,7.4,77.9,0.8,100",
      "01-02,蒸白米饭（熟）,485,2.6,25.9,0.3,100",
      "99-BAD,脏数据测试,200,50,50,50,100",
    ].join("\n");
    const cfctRows = parseCsv(cfctCsv);

    const tfdaRows = [
      {
        整合編號: "J01002",
        樣品名稱: "茶葉蛋（煮熟）",
        俗名: "茶叶蛋,卤蛋",
        食品分類: "蛋類",
        "修正熱量(kcal)": 154,
        "粗蛋白(g)": 13.4,
        "總碳水化合物(g)": 1.8,
        "粗脂肪(g)": 10.2,
        可食部: 88,
      },
    ];

    const usdaRows = [
      {
        fdcId: 171477,
        description: "Chicken, broilers or fryers, breast, meat only, raw",
        foodNutrients: [
          { nutrient: { number: "208", name: "Energy", unitName: "kcal" }, amount: 120 },
          { nutrient: { number: "203", name: "Protein", unitName: "g" }, amount: 22.5 },
          {
            nutrient: { number: "205", name: "Carbohydrate, by difference", unitName: "g" },
            amount: 0,
          },
          { nutrient: { number: "204", name: "Total lipid (fat)", unitName: "g" }, amount: 2.6 },
        ],
      },
      {
        fdcId: 999999,
        description: "Corrupted USDA item",
        foodNutrients: [
          { nutrient: { number: "208", name: "Energy", unitName: "kcal" }, amount: 900 },
          { nutrient: { number: "203", name: "Protein", unitName: "g" }, amount: 5 },
          {
            nutrient: { number: "205", name: "Carbohydrate, by difference", unitName: "g" },
            amount: 5,
          },
          { nutrient: { number: "204", name: "Total lipid (fat)", unitName: "g" }, amount: 1 },
        ],
      },
    ];

    const result = runFoodCatalogEtl({
      cfct6: cfctRows,
      tfda: tfdaRows,
      usdaFoundation: usdaRows,
    });

    assert.equal(result.report.rejectedCount, 2);
    assert.equal(result.items.length, 4);
    const rawRice = result.items.find((i) => i.nameZh === "白大米（生）");
    const cookedRice = result.items.find((i) => i.nameZh === "蒸白米饭（熟）");
    assert.ok(rawRice);
    assert.ok(cookedRice);
    assert.equal(rawRice.state, "raw");
    assert.equal(cookedRice.state, "cooked_steamed");
    assert.ok(rawRice.per100g.kcal > 340 && rawRice.per100g.kcal < 355);
    assert.ok(cookedRice.per100g.kcal > 110 && cookedRice.per100g.kcal < 120);
  });
});
