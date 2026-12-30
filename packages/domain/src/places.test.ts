import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ChainItemSchema, NearbyPlaceSchema, type SavedPlace } from "./contracts.ts";
import { expectedAtwaterKcal } from "./foodMath.ts";
import {
  computeDishFitScore,
  encodeGeohash,
  estimatePlaceFitness,
  EVERGREEN_CHAIN_ITEMS,
  haversineDistanceM,
  isInMainlandChina,
  matchEvergreenChainItems,
  rankNearbyPlaces,
  toChainItem,
} from "./places.ts";

describe("places (geo math, 30+ evergreen chain items, visited-first ranking)", () => {
  it("distinguishes Mainland China from HK, Macau, Taiwan, and overseas accurately", () => {
    // Mainland China -> true (needs WGS-84 -> GCJ-02)
    assert.equal(isInMainlandChina(39.9042, 116.4074), true); // Beijing
    assert.equal(isInMainlandChina(31.2304, 121.4737), true); // Shanghai
    assert.equal(isInMainlandChina(22.5431, 114.0579), true); // Shenzhen
    assert.equal(isInMainlandChina(23.1291, 113.2644), true); // Guangzhou
    assert.equal(isInMainlandChina(30.5728, 104.0668), true); // Chengdu
    assert.equal(isInMainlandChina(24.4798, 118.0894), true); // Xiamen
    assert.equal(isInMainlandChina(18.2528, 109.512), true); // Sanya (Hainan)
    assert.equal(isInMainlandChina(45.8038, 126.5349), true); // Harbin

    // HK, Macau, Taiwan & overseas -> false (keep WGS-84, no GCJ-02 conversion)
    assert.equal(isInMainlandChina(22.3193, 114.1694), false); // Hong Kong
    assert.equal(isInMainlandChina(22.1987, 113.5439), false); // Macau
    assert.equal(isInMainlandChina(25.033, 121.5654), false); // Taipei
    assert.equal(isInMainlandChina(22.6273, 120.3014), false); // Kaohsiung
    assert.equal(isInMainlandChina(35.6762, 139.6503), false); // Tokyo
    assert.equal(isInMainlandChina(37.5665, 126.978), false); // Seoul
    assert.equal(isInMainlandChina(1.3521, 103.8198), false); // Singapore
    assert.equal(isInMainlandChina(21.0285, 105.8542), false); // Hanoi
    assert.equal(isInMainlandChina(37.7749, -122.4194), false); // San Francisco
    assert.equal(isInMainlandChina(Number.NaN, 116.4), false);
    assert.equal(isInMainlandChina(95, 116.4), false);
  });

  it("encodes standard Niemeyer Base32 geohash accurately and validates bounds", () => {
    // Canonical Wikipedia geohash test vector: (57.64911, 10.40744) -> "u4pruydqqvj"
    assert.equal(encodeGeohash(57.64911, 10.40744, 11), "u4pruydqqvj");
    assert.equal(encodeGeohash(0, 0, 6), "s00000");
    assert.equal(encodeGeohash(39.9042, 116.4074, 6), "wx4g0b");
    assert.equal(encodeGeohash(31.2304, 121.4737, 6), "wtw3sj");
    assert.equal(encodeGeohash(39.9042, 116.4074).length, 6);

    assert.throws(() => encodeGeohash(91, 116), RangeError);
    assert.throws(() => encodeGeohash(39, 181), RangeError);
    assert.throws(() => encodeGeohash(39, 116, 0), RangeError);
    assert.throws(() => encodeGeohash(39, 116, 13), RangeError);
  });

  it("computes WGS-84 Haversine great-circle distance accurately", () => {
    assert.equal(haversineDistanceM(31.2304, 121.4737, 31.2304, 121.4737), 0);

    // 1 degree of latitude along a meridian = 2 * pi * 6371008.8 / 360 = 111,195.08 m
    const oneDegLat = haversineDistanceM(30, 120, 31, 120);
    assert.ok(Math.abs(oneDegLat - 111_195.1) < 1.0, `Expected ~111195.1m, got ${oneDegLat}`);

    // Beijing Tiananmen -> Shanghai People's Square (~1,068 km)
    const bjToSh = haversineDistanceM(39.9042, 116.4074, 31.2304, 121.4737);
    assert.ok(bjToSh > 1_060_000 && bjToSh < 1_075_000, `Unexpected BJ-SH distance: ${bjToSh}`);
    assert.equal(bjToSh, haversineDistanceM(31.2304, 121.4737, 39.9042, 116.4074));

    assert.throws(() => haversineDistanceM(Number.NaN, 120, 31, 120), RangeError);
    assert.throws(() => haversineDistanceM(91, 120, 31, 120), RangeError);
  });

  it("provides >=25 unique, Atwater-consistent evergreen Chinese chain items and matches brands", () => {
    assert.ok(
      EVERGREEN_CHAIN_ITEMS.length >= 25,
      `Expected >=25 items, got ${EVERGREEN_CHAIN_ITEMS.length}`,
    );
    const ids = new Set<string>();
    for (const entry of EVERGREEN_CHAIN_ITEMS) {
      assert.equal(ids.has(entry.id), false, `Duplicate chain item id: ${entry.id}`);
      ids.add(entry.id);
      const chainItem = toChainItem(entry);
      assert.equal(ChainItemSchema.safeParse(chainItem).success, true);

      // Verify Atwater physical conservation (<=15% deviation)
      const expected = expectedAtwaterKcal({
        proteinG: entry.proteinG,
        carbsG: entry.carbsG,
        fatG: entry.fatG,
      });
      if (entry.kcal >= 20) {
        const devPct = (Math.abs(entry.kcal - expected) / expected) * 100;
        assert.ok(devPct <= 15, `${entry.id} Atwater dev ${devPct.toFixed(1)}% exceeds 15%`);
      }
    }

    assert.ok(
      matchEvergreenChainItems("麦当劳（科技园餐厅）").some((i) => i.name.includes("板烧鸡腿堡")),
    );
    assert.ok(matchEvergreenChainItems("Subway赛百味").some((i) => i.name.includes("6寸香烤鸡胸")));
    assert.ok(matchEvergreenChainItems("肯德基KFC").some((i) => i.name.includes("新奥尔良")));
    assert.ok(matchEvergreenChainItems("全家FamilyMart便利店").length >= 4);
    assert.ok(matchEvergreenChainItems("罗森LAWSON").some((i) => i.name.includes("关东煮")));
    assert.ok(matchEvergreenChainItems("瑞幸咖啡").some((i) => i.name.includes("生椰拿铁")));
    assert.ok(
      matchEvergreenChainItems("沙县小吃(南山店)").some((i) => i.name.includes("去皮卤鸡腿饭")),
    );
    assert.ok(matchEvergreenChainItems("八合里潮汕牛肉火锅").some((i) => i.name.includes("吊龙")));
    assert.ok(matchEvergreenChainItems("张亮麻辣烫").length >= 1);
    assert.equal(matchEvergreenChainItems("完全无关的五金店", "五金").length, 0);
  });

  it("pins visited saved places above unvisited POIs, scores macro fit, and degrades gracefully without Amap POIs", () => {
    const userLat = 31.2304;
    const userLng = 121.4737;
    const remainingBudget = { kcal: 550, proteinG: 45, carbsG: 50, fatG: 16 };

    const savedLightPlace: SavedPlace = {
      id: "sp-1",
      poiId: "B0FF001",
      name: "楼下轻食实验室",
      category: "轻食沙拉",
      address: "南京东路 100 号",
      lat: 31.231,
      lng: 121.474,
      avgCostCny: 42,
      businessHours: "10:00-21:00",
      fitnessScore: 90,
      oilRating: "light",
      visitCount: 5,
      note: "油醋汁另放",
      lastVisitedAt: "2026-04-10T12:00:00Z",
      createdAt: "2026-03-01T12:00:00Z",
      updatedAt: "2026-04-10T12:00:00Z",
      dishes: [
        {
          id: "d-1",
          placeId: "sp-1",
          poiId: "B0FF001",
          name: "香煎鸡胸藜麦碗",
          grams: 380,
          kcal: 440,
          proteinG: 40,
          carbsG: 44,
          fatG: 11,
          oilNote: "油醋汁另放",
          source: "user_logged",
          createdAt: "2026-04-01T12:00:00Z",
        },
      ],
    };

    const savedHeavyPlace: SavedPlace = {
      id: "sp-2",
      poiId: "B0FF002",
      name: "巷口重油拌面馆",
      category: "面馆",
      address: "南京东路 120 号",
      lat: 31.2308,
      lng: 121.4738,
      avgCostCny: 28,
      businessHours: null,
      fitnessScore: 55,
      oilRating: "heavy",
      visitCount: 2,
      note: null,
      lastVisitedAt: "2026-04-05T12:00:00Z",
      createdAt: "2026-03-05T12:00:00Z",
      updatedAt: "2026-04-05T12:00:00Z",
      dishes: [
        {
          id: "d-2",
          placeId: "sp-2",
          poiId: "B0FF002",
          name: "红油拌面",
          grams: 350,
          kcal: 860,
          proteinG: 14,
          carbsG: 110,
          fatG: 38,
          oilNote: "重油",
          source: "user_logged",
          createdAt: "2026-04-05T12:00:00Z",
        },
      ],
    };

    const farSavedPlace: SavedPlace = {
      ...savedLightPlace,
      id: "sp-far",
      poiId: "B0FF999",
      name: "很远的店",
      lat: 31.35, // >13km away
      lng: 121.4737,
    };

    const result = rankNearbyPlaces({
      userLat,
      userLng,
      remainingBudget,
      budgetCny: 50,
      savedPlaces: [savedHeavyPlace, savedLightPlace, farSavedPlace],
      candidatePois: [
        {
          poiId: "B0FF003",
          name: "麦当劳（人民广场店）",
          category: "快餐",
          address: "西藏中路 10 号",
          lat: 31.2305,
          lng: 121.4738,
          avgCostCny: 35,
        },
        {
          poiId: "B0FF004",
          name: "老字号重油烧烤",
          category: "烧烤",
          address: "福州路 200 号",
          lat: 31.232,
          lng: 121.475,
          avgCostCny: 95,
        },
        {
          poiId: "B0FF001",
          name: "楼下轻食实验室",
          category: "轻食沙拉",
          address: "南京东路 100 号",
          lat: 31.231,
          lng: 121.474,
          avgCostCny: 42,
        },
      ],
    });

    // Both nearby saved places pinned before discovered places; far saved place excluded (>3000m)
    assert.equal(result.savedPlaces.length, 2);
    assert.equal(result.discoveredPlaces.length, 2);
    assert.equal(result.places[0].visited, true);
    assert.equal(result.places[1].visited, true);
    assert.equal(result.places[2].visited, false);
    // Light high-protein saved place beats heavy noodle saved place by fitScore
    assert.equal(result.savedPlaces[0].poiId, "B0FF001");
    assert.ok(result.savedPlaces[0].fitScore > result.savedPlaces[1].fitScore);

    // Discovered McDonald's hits chain DB and beats heavy BBQ; unvisited nullable fields are null per #48
    const mcd = result.discoveredPlaces.find((p) => p.poiId === "B0FF003");
    const bbq = result.discoveredPlaces.find((p) => p.poiId === "B0FF004");
    assert.ok(mcd && bbq);
    assert.equal(mcd.placeId, null);
    assert.equal(mcd.lastVisitedAt, null);
    assert.equal(mcd.oilRating, null);
    assert.equal(mcd.note, null);
    assert.ok(mcd.chainMatches.length >= 4);
    assert.ok(mcd.fitScore > bbq.fitScore);

    for (const p of result.places) {
      assert.equal(NearbyPlaceSchema.safeParse(p).success, true);
    }

    // No Amap POIs (amapConfigured: false): still returns nearby saved places via pure Haversine!
    const offlineOnly = rankNearbyPlaces({
      userLat,
      userLng,
      remainingBudget,
      savedPlaces: [savedLightPlace, farSavedPlace],
      candidatePois: [],
    });
    assert.equal(offlineOnly.savedPlaces.length, 1);
    assert.equal(offlineOnly.savedPlaces[0].poiId, "B0FF001");
    assert.equal(offlineOnly.discoveredPlaces.length, 0);

    // Helper sanity checks
    assert.ok(
      computeDishFitScore({ kcal: 420, proteinG: 40, carbsG: 40, fatG: 10 }, remainingBudget) >
        computeDishFitScore({ kcal: 900, proteinG: 10, carbsG: 120, fatG: 42 }, remainingBudget),
    );
    assert.equal(
      estimatePlaceFitness({ name: "潮汕牛肉火锅", category: "火锅", distanceM: 300 }).oilRating,
      "light",
    );
    assert.equal(
      estimatePlaceFitness({ name: "深夜烧烤摊", category: "烧烤", distanceM: 2500 }).oilRating,
      "heavy",
    );
  });
});
