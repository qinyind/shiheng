import type {
  ChainItem,
  NearbyPlace,
  PlaceAiSuggestion,
  PlaceDish,
  PlaceOilRating,
  SavedPlace,
} from "./contracts.ts";
import { round } from "./numbers.ts";

/**
 * 高德外食地理数学、25+ 国内连锁长青单品基准库与好店置顶匹配排序引擎
 *
 * 权威依据：
 * 1. WGS-84 / IUGG 地球平均半径 R = 6,371,008.8 m（Moritz, H., 2000, J. Geodesy 74:128-162），
 *    用于 Haversine 球面大圆距离计算。
 * 2. Niemeyer, G. (2008) Geohash Base32 空间网格编码（"0123456789bcdefghjkmnpqrstuvwxyz"）：
 *    6 位精度约 1.22 km × 0.61 km（赤道）/ 0.94 km × 0.61 km（北纬 39°），适用于 24h POI 缓存键。
 * 3. 高德 Web 服务坐标规范：仅中国大陆坐标需通过 `/v3/assistant/coordinate/convert?coordsys=gps`
 *    将 WGS-84 转为 GCJ-02，港澳台及海外直接保持 WGS-84 不转换。
 * 4. 连锁长青单品营养数据源自品牌官方公开营养成分表（麦当劳/肯德基/赛百味/瑞幸）、
 *    CFCT 第6版标准版及便利店实测包装 GB 28050 标签，全部满足 Atwater 能量守恒。
 */

/** IUGG / WGS-84 地球平均半径（米） */
export const EARTH_MEAN_RADIUS_M = 6_371_008.8;

/** Gustavo Niemeyer (2008) 标准 Geohash Base32 字符表 */
export const GEOHASH_BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

const DEG_TO_RAD = Math.PI / 180;

/**
 * 判断 WGS-84 坐标是否位于中国大陆境内（粗边界 + 显式排除港澳台及日韩东南亚周边）：
 * - 仅返回 true 时调用高德 WGS-84 → GCJ-02 转换；
 * - 香港、澳门、台湾及海外均返回 false，不进行火星坐标转换。
 */
export function isInMainlandChina(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;

  // 中国大陆及海南岛外包粗边界（不含南海远海岛礁）
  if (lat < 18.15 || lat > 53.56 || lng < 73.5 || lng > 135.08) {
    return false;
  }

  // 排除台湾省及澎湖列岛（厦门 24.48,118.09 / 福州 26.07,119.30 仍为 true）
  if (lat >= 21.85 && lat <= 25.35 && lng >= 119.4 && lng <= 122.15) {
    return false;
  }

  // 排除香港特别行政区（深圳福田/罗湖 ~22.54°N 仍为 true）
  if (lat >= 22.14 && lat <= 22.5 && lng >= 113.83 && lng <= 114.44) {
    return false;
  }

  // 排除澳门特别行政区（珠海主城区 ~22.27°N 仍为 true）
  if (lat >= 22.1 && lat <= 22.22 && lng >= 113.52 && lng <= 113.6) {
    return false;
  }

  // 排除朝鲜半岛、日本九州/冲绳及东海/黄海外海（鸭绿江口丹东 40.0°N,124.38°E 以南且 123.5°E 以东均为非大陆）
  if (lat < 39.8 && lng > 123.5) {
    return false;
  }

  // 排除中南半岛北部（如河内 21.03°N,105.85°E；保留西双版纳 22.0°N、南宁 22.8°N、海南 108.6°E..111.1°E）
  if (lat < 21.2 && lng < 108.5) {
    return false;
  }

  return true;
}

/**
 * 标准 Base32 Geohash 编码（默认 precision = 6，网格约 1.2km × 0.6km，用于 24h POI 缓存键）
 */
export function encodeGeohash(lat: number, lng: number, precision = 6): string {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new RangeError("lat must be a finite number in [-90, 90]");
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new RangeError("lng must be a finite number in [-180, 180]");
  }
  if (!Number.isInteger(precision) || precision < 1 || precision > 12) {
    throw new RangeError("precision must be an integer in [1, 12]");
  }

  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let isEvenBit = true;
  let bit = 0;
  let ch = 0;
  let hash = "";

  while (hash.length < precision) {
    if (isEvenBit) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) {
        ch = (ch << 1) | 1;
        lngMin = mid;
      } else {
        ch = ch << 1;
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        ch = (ch << 1) | 1;
        latMin = mid;
      } else {
        ch = ch << 1;
        latMax = mid;
      }
    }
    isEvenBit = !isEvenBit;
    bit++;
    if (bit === 5) {
      hash += GEOHASH_BASE32[ch];
      bit = 0;
      ch = 0;
    }
  }

  return hash;
}

/**
 * Haversine 球面大圆距离（米），采用 WGS-84/IUGG 地球平均半径 6,371,008.8 m
 */
export function haversineDistanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) {
    throw new RangeError("coordinates must be finite numbers");
  }
  if (
    lat1 < -90 ||
    lat1 > 90 ||
    lat2 < -90 ||
    lat2 > 90 ||
    lng1 < -180 ||
    lng1 > 180 ||
    lng2 < -180 ||
    lng2 > 180
  ) {
    throw new RangeError("coordinates out of valid WGS-84 range");
  }
  if (lat1 === lat2 && lng1 === lng2) return 0;

  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const a = Math.min(1, sinDLat * sinDLat + Math.cos(phi1) * Math.cos(phi2) * sinDLng * sinDLng);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return round(EARTH_MEAN_RADIUS_M * c, 1);
}

// ---------------------------------------------------------------------------
// 32 项国内长青连锁与便利店高频单品基准库（严格通过 Atwater 守恒校验）
// ---------------------------------------------------------------------------

export interface EvergreenChainCatalogEntry extends ChainItem {
  readonly brandKeywords: readonly string[];
  readonly tags: readonly string[];
  readonly source: string;
}

export const EVERGREEN_CHAIN_ITEMS: readonly EvergreenChainCatalogEntry[] = [
  // ---- 麦当劳 McDonald's ----
  {
    id: "chain-mcd-grilled-chicken-nosauce",
    brand: "麦当劳",
    brandKeywords: ["麦当劳", "mcdonald", "金拱门"],
    name: "板烧鸡腿堡（去酱）",
    category: "西式快餐",
    grams: 185,
    kcal: 368,
    proteinG: 26,
    carbsG: 38,
    fatG: 12,
    tip: "下单备注去美乃滋酱可省约 70-90 kcal，减脂期外食高性价比蛋白源",
    tags: ["高蛋白", "控油", "去酱"],
    source: "麦当劳中国官方营养成分表（扣减标准蛋黄酱约 10g）",
  },
  {
    id: "chain-mcd-grilled-chicken-std",
    brand: "麦当劳",
    brandKeywords: ["麦当劳", "mcdonald", "金拱门"],
    name: "板烧鸡腿堡（标准）",
    category: "西式快餐",
    grams: 205,
    kcal: 438,
    proteinG: 26,
    carbsG: 39,
    fatG: 19,
    tip: "标准版含烤鸡腿与美乃滋，搭配无糖美式或零度可乐可稳控总热量",
    tags: ["高蛋白", "快餐"],
    source: "麦当劳中国官方营养成分表",
  },
  {
    id: "chain-mcd-spicy-chicken",
    brand: "麦当劳",
    brandKeywords: ["麦当劳", "mcdonald", "金拱门"],
    name: "麦辣鸡腿堡",
    category: "西式快餐",
    grams: 210,
    kcal: 525,
    proteinG: 24,
    carbsG: 48,
    fatG: 26,
    tip: "裹粉油炸脂肪偏高，建议去酱且当日其余餐次减少用油",
    tags: ["油炸提醒", "控脂"],
    source: "麦当劳中国官方营养成分表",
  },
  {
    id: "chain-mcd-corn-cup-large",
    brand: "麦当劳",
    brandKeywords: ["麦当劳", "mcdonald", "金拱门"],
    name: "玉米杯（大杯，不加黄油）",
    category: "西式快餐",
    grams: 135,
    kcal: 118,
    proteinG: 4,
    carbsG: 22,
    fatG: 1.6,
    tip: "优质粗粮碳水替代薯条，避免额外拌入黄油包",
    tags: ["低脂", "粗粮替代"],
    source: "麦当劳中国官方营养成分表",
  },
  {
    id: "chain-mcd-egg-mcmuffin",
    brand: "麦当劳",
    brandKeywords: ["麦当劳", "mcdonald", "金拱门"],
    name: "烟肉蛋麦满分",
    category: "西式快餐",
    grams: 140,
    kcal: 305,
    proteinG: 17,
    carbsG: 28,
    fatG: 14,
    tip: "早餐友好选择，热量可控且提供约 17g 优质蛋白",
    tags: ["早餐", "便携"],
    source: "麦当劳中国官方营养成分表",
  },

  // ---- 赛百味 Subway ----
  {
    id: "chain-subway-6in-chicken-nosauce",
    brand: "赛百味",
    brandKeywords: ["赛百味", "subway"],
    name: "6寸香烤鸡胸全麦三明治（无酱）",
    category: "轻食三明治",
    grams: 230,
    kcal: 315,
    proteinG: 27,
    carbsG: 41,
    fatG: 4.5,
    tip: "选全麦面包加满生菜黄瓜番茄，仅加黑胡椒或少量黄芥末，极低脂高蛋白",
    tags: ["极低脂", "高蛋白", "全麦"],
    source: "Subway 中国公开营养表（全麦+香烤鸡胸+蔬菜，无蛋黄酱）",
  },
  {
    id: "chain-subway-6in-beef-nosauce",
    brand: "赛百味",
    brandKeywords: ["赛百味", "subway"],
    name: "6寸嫩牛全麦三明治（无酱）",
    category: "轻食三明治",
    grams: 230,
    kcal: 325,
    proteinG: 25,
    carbsG: 42,
    fatG: 6,
    tip: "避开千岛酱/蛋黄酱/蛋黄芝士酱，可补红肉铁质同时稳住脂肪预算",
    tags: ["低脂", "高蛋白"],
    source: "Subway 中国公开营养表（全麦+烤牛肉+蔬菜，无高脂酱）",
  },
  {
    id: "chain-subway-chicken-salad",
    brand: "赛百味",
    brandKeywords: ["赛百味", "subway"],
    name: "香烤鸡胸能量沙拉（油醋汁另放）",
    category: "轻食沙拉",
    grams: 290,
    kcal: 195,
    proteinG: 24,
    carbsG: 13,
    fatG: 5,
    tip: "碳水额度紧张时的绝佳晚餐选择，建议单加一份鸡胸可把蛋白拉到 45g+",
    tags: ["低碳", "高蛋白", "低脂"],
    source: "Subway 中国公开营养表",
  },

  // ---- 肯德基 KFC ----
  {
    id: "chain-kfc-orleans-grilled",
    brand: "肯德基",
    brandKeywords: ["肯德基", "kfc"],
    name: "新奥尔良烤鸡腿堡（少酱/去酱）",
    category: "西式快餐",
    grams: 195,
    kcal: 395,
    proteinG: 25,
    carbsG: 43,
    fatG: 13,
    tip: "非油炸烤制鸡腿肉，备注去色拉酱可把脂肪压在 13g 左右",
    tags: ["烤制", "高蛋白"],
    source: "百胜中国公开营养参考（去部分色拉酱）",
  },
  {
    id: "chain-kfc-tender-beef-wrap",
    brand: "肯德基",
    brandKeywords: ["肯德基", "kfc"],
    name: "嫩牛五方",
    category: "西式快餐",
    grams: 235,
    kcal: 515,
    proteinG: 24,
    carbsG: 52,
    fatG: 23,
    tip: "内含脆玉米片与调味酱脂肪偏高，训练日午餐较合适，减脂晚餐建议少选",
    tags: ["中等热量", "注意脂肪"],
    source: "百胜中国公开营养参考",
  },
  {
    id: "chain-kfc-original-chicken-skinless",
    brand: "肯德基",
    brandKeywords: ["肯德基", "kfc"],
    name: "吮指原味鸡（去皮鸡胸/旁肋块）",
    category: "西式快餐",
    grams: 110,
    kcal: 215,
    proteinG: 27,
    carbsG: 5,
    fatG: 9.5,
    tip: "撕掉裹粉外皮后蛋白密度极高，适合快速补足 25g+ 蛋白缺口",
    tags: ["去皮技巧", "高蛋白"],
    source: "USDA / 快餐去皮实测换算",
  },

  // ---- 便利店高频（全家 / 罗森 / 7-11） ----
  {
    id: "chain-cvs-chicken-breast-100g",
    brand: "便利店（全家/罗森/7-11）",
    brandKeywords: [
      "全家",
      "familymart",
      "罗森",
      "lawson",
      "7-11",
      "7-eleven",
      "711",
      "便利蜂",
      "美宜佳",
      "便利店",
    ],
    name: "即食鸡胸肉（原味/黑椒 100g）",
    category: "便利店",
    grams: 100,
    kcal: 128,
    proteinG: 24.5,
    carbsG: 2.5,
    fatG: 2.2,
    tip: "每 100g 提供近 25g 纯蛋白，注意查看包装钠含量并多喝水",
    tags: ["极高蛋白", "极低脂", "便携"],
    source: "国内主流便利店即食鸡胸 GB 28050 包装标签均值",
  },
  {
    id: "chain-cvs-tea-egg",
    brand: "便利店（全家/罗森/7-11）",
    brandKeywords: [
      "全家",
      "familymart",
      "罗森",
      "lawson",
      "7-11",
      "7-eleven",
      "711",
      "便利蜂",
      "美宜佳",
      "便利店",
    ],
    name: "茶叶蛋/卤蛋（1颗去壳约 50g）",
    category: "便利店",
    grams: 50,
    kcal: 76,
    proteinG: 6.5,
    carbsG: 1.2,
    fatG: 5,
    tip: "稳定百搭蛋白加餐，买两颗即可补充 13g 优质完全蛋白",
    tags: ["加餐", "完全蛋白"],
    source: "CFCT 第6版标准版鸡蛋煮制数据",
  },
  {
    id: "chain-cvs-tuna-onigiri",
    brand: "便利店（全家/罗森/7-11）",
    brandKeywords: [
      "全家",
      "familymart",
      "罗森",
      "lawson",
      "7-11",
      "7-eleven",
      "711",
      "便利蜂",
      "美宜佳",
      "便利店",
    ],
    name: "金枪鱼/三文鱼饭团（1个）",
    category: "便利店",
    grams: 110,
    kcal: 192,
    proteinG: 6.5,
    carbsG: 34,
    fatG: 3.2,
    tip: "练前优质快碳来源，搭配 1 袋鸡胸或 2 颗卤蛋就是完整一餐",
    tags: ["低脂碳水", "练前友好"],
    source: "全家/罗森三角饭团 GB 28050 营养表均值",
  },
  {
    id: "chain-cvs-oden-radish-konjac",
    brand: "便利店（全家/罗森/7-11）",
    brandKeywords: [
      "全家",
      "familymart",
      "罗森",
      "lawson",
      "7-11",
      "7-eleven",
      "711",
      "便利蜂",
      "便利店",
    ],
    name: "关东煮白萝卜 + 魔芋丝组合",
    category: "便利店",
    grams: 220,
    kcal: 48,
    proteinG: 1.6,
    carbsG: 9.5,
    fatG: 0.4,
    tip: "超大体积饱腹神器且几乎零脂肪，不喝汤可显著降低钠摄入",
    tags: ["高饱腹", "极低热量", "控油"],
    source: "CFCT 第6版白萝卜与魔芋制品换算",
  },
  {
    id: "chain-cvs-oden-protein-combo",
    brand: "便利店（全家/罗森/7-11）",
    brandKeywords: [
      "全家",
      "familymart",
      "罗森",
      "lawson",
      "7-11",
      "7-eleven",
      "711",
      "便利蜂",
      "便利店",
    ],
    name: "关东煮卤蛋 + 北豆腐 + 白萝卜组合",
    category: "便利店",
    grams: 250,
    kcal: 168,
    proteinG: 14.5,
    carbsG: 11,
    fatG: 7.2,
    tip: "避开高脂鱼豆腐/撒尿牛丸/炸腐竹，选蛋、豆腐、萝卜和魔芋最稳妥",
    tags: ["高饱腹", "低热量", "避坑丸子"],
    source: "CFCT 第6版与便利店关东煮营养表",
  },
  {
    id: "chain-cvs-grilled-drumstick-skinless",
    brand: "便利店（全家/罗森/7-11）",
    brandKeywords: [
      "全家",
      "familymart",
      "罗森",
      "lawson",
      "7-11",
      "7-eleven",
      "711",
      "便利蜂",
      "便利店",
    ],
    name: "便利店奥尔良烤鸡腿（去皮净肉）",
    category: "便利店",
    grams: 110,
    kcal: 178,
    proteinG: 24,
    carbsG: 4,
    fatG: 7.2,
    tip: "去皮后油脂减半，口感比水煮鸡胸更友好",
    tags: ["高蛋白", "去皮控脂"],
    source: "CFCT 第6版去皮烤鸡腿换算",
  },
  {
    id: "chain-cvs-unsweetened-soymilk",
    brand: "便利店（全家/罗森/7-11）",
    brandKeywords: [
      "全家",
      "familymart",
      "罗森",
      "lawson",
      "7-11",
      "7-eleven",
      "711",
      "便利蜂",
      "美宜佳",
      "便利店",
    ],
    name: "无糖鲜豆浆（300ml）",
    category: "便利店",
    grams: 300,
    kcal: 96,
    proteinG: 9.6,
    carbsG: 4.5,
    fatG: 4.2,
    tip: "认准配料表无白砂糖版本，早餐补蛋白低升糖",
    tags: ["无糖", "植物蛋白"],
    source: "常见冷藏无糖豆浆 GB 28050 标签均值",
  },

  // ---- 瑞幸咖啡 Luckin ----
  {
    id: "chain-luckin-americano-nosugar",
    brand: "瑞幸咖啡",
    brandKeywords: ["瑞幸", "luckin"],
    name: "标准美式/冰美式（不另加糖）",
    category: "咖啡饮品",
    grams: 400,
    kcal: 12,
    proteinG: 0.6,
    carbsG: 2,
    fatG: 0.2,
    tip: "近乎零热量提神利器，训练前 30-45 分钟饮用有助于维持训练表现",
    tags: ["极低热量", "无糖"],
    source: "瑞幸公开咖啡热量参考与 USDA 现煮美式基准",
  },
  {
    id: "chain-luckin-coconut-latte-nosugar",
    brand: "瑞幸咖啡",
    brandKeywords: ["瑞幸", "luckin"],
    name: "生椰拿铁（不另加糖，大杯）",
    category: "咖啡饮品",
    grams: 420,
    kcal: 215,
    proteinG: 2.5,
    carbsG: 22,
    fatG: 13,
    tip: "厚椰乳本身含椰子油与少量糖分，不另加糖仍约 215 kcal，计入下午加餐预算",
    tags: ["隐藏热量提醒", "不另加糖"],
    source: "瑞幸公开饮品检测与厚椰乳配方折算",
  },
  {
    id: "chain-luckin-latte-skim-nosugar",
    brand: "瑞幸咖啡",
    brandKeywords: ["瑞幸", "luckin"],
    name: "经典拿铁（换脱脂奶/不另加糖）",
    category: "咖啡饮品",
    grams: 420,
    kcal: 118,
    proteinG: 10.5,
    carbsG: 15,
    fatG: 1.8,
    tip: "比生椰拿铁省近 100 kcal 且额外带来 ~10g 优质乳蛋白",
    tags: ["高蛋白饮品", "低脂"],
    source: "脱脂牛乳 300ml + 双份浓缩标准折算",
  },

  // ---- 沙县小吃 Shaxian ----
  {
    id: "chain-shaxian-chicken-leg-rice",
    brand: "沙县小吃",
    brandKeywords: ["沙县"],
    name: "去皮卤鸡腿饭（半份米饭+烫青菜）",
    category: "中式快餐",
    grams: 360,
    kcal: 465,
    proteinG: 33,
    carbsG: 54,
    fatG: 13,
    tip: "经典健身外食套餐：鸡腿去皮、不淋卤汁、加一颗卤蛋可再 +6.5g 蛋白",
    tags: ["高蛋白", "性价比", "去皮少汁"],
    source: "CFCT 第6版去皮卤鸡腿+白米饭+烫青菜实测组合",
  },
  {
    id: "chain-shaxian-steamed-dumplings",
    brand: "沙县小吃",
    brandKeywords: ["沙县"],
    name: "柳叶蒸饺（1笼8个，蘸醋）",
    category: "中式快餐",
    grams: 180,
    kcal: 372,
    proteinG: 15,
    carbsG: 51,
    fatG: 12,
    tip: "建议再配一份瘦肉炖罐补蛋白，避开花生酱拌面（单碗脂肪常超 25g）",
    tags: ["蒸制控油", "避坑拌面"],
    source: "CFCT 第6版猪肉白菜蒸饺基准",
  },
  {
    id: "chain-shaxian-lean-pork-soup",
    brand: "沙县小吃",
    brandKeywords: ["沙县"],
    name: "香菇瘦肉炖罐（撇浮油）",
    category: "中式快餐",
    grams: 300,
    kcal: 165,
    proteinG: 22,
    carbsG: 6,
    fatG: 5.8,
    tip: "高蛋白低脂暖胃补强，注意撇去表层浮油且少喝咸汤底",
    tags: ["高蛋白", "低脂汤品"],
    source: "CFCT 第6版猪瘦肉炖汤基准",
  },

  // ---- 潮汕牛肉火锅 Chaoshan Beef Hotpot ----
  {
    id: "chain-chaoshan-diaolong",
    brand: "潮汕牛肉火锅",
    brandKeywords: ["潮汕牛肉", "牛肉火锅", "八合里", "左庭右院", "陈记顺和", "鲜牛肉火锅"],
    name: "吊龙（清汤涮，150g生重）",
    category: "潮汕牛肉火锅",
    grams: 150,
    kcal: 245,
    proteinG: 30,
    carbsG: 0.5,
    fatG: 13.5,
    tip: "带少量边油口感嫩滑，蘸海鲜酱油+小米辣代替沙茶酱可省 120+ kcal",
    tags: ["清汤涮煮", "高蛋白", "避坑沙茶酱"],
    source: "CFCT 第6版牛里脊/外脊部位基准",
  },
  {
    id: "chain-chaoshan-shiren",
    brand: "潮汕牛肉火锅",
    brandKeywords: ["潮汕牛肉", "牛肉火锅", "八合里", "左庭右院", "陈记顺和", "鲜牛肉火锅"],
    name: "匙仁（清汤涮，150g生重）",
    category: "潮汕牛肉火锅",
    grams: 150,
    kcal: 222,
    proteinG: 31,
    carbsG: 0.5,
    fatG: 10.5,
    tip: "肩胛瘦肉部位脂肪低于吊龙，牛骨清汤涮 8-10 秒即可",
    tags: ["清汤涮煮", "高蛋白", "中低脂"],
    source: "CFCT 第6版牛肩胛瘦肉基准",
  },
  {
    id: "chain-chaoshan-nenrou",
    brand: "潮汕牛肉火锅",
    brandKeywords: ["潮汕牛肉", "牛肉火锅", "八合里", "左庭右院", "陈记顺和", "鲜牛肉火锅"],
    name: "嫩肉（清汤涮，150g生重）",
    category: "潮汕牛肉火锅",
    grams: 150,
    kcal: 186,
    proteinG: 32,
    carbsG: 0.5,
    fatG: 6.2,
    tip: "潮汕牛肉火锅减脂首选纯瘦部位，避开肥胼/胸口朥（脂肪极高）",
    tags: ["极高蛋白", "低脂", "减脂首选"],
    source: "CFCT 第6版牛臀/后腿瘦肉基准",
  },
  {
    id: "chain-chaoshan-beef-balls",
    brand: "潮汕牛肉火锅",
    brandKeywords: ["潮汕牛肉", "牛肉火锅", "八合里", "左庭右院", "陈记顺和", "鲜牛肉火锅"],
    name: "手打鲜牛肉丸（清汤涮，100g）",
    category: "潮汕牛肉火锅",
    grams: 100,
    kcal: 198,
    proteinG: 18,
    carbsG: 7,
    fatG: 10.8,
    tip: "适量点半份解馋，优先以嫩肉/匙仁+白萝卜/生菜为主力",
    tags: ["适量搭配", "高蛋白"],
    source: "CFCT 第6版牛肉丸基准",
  },

  // ---- 轻食 / 沙拉品牌 ----
  {
    id: "chain-salad-chicken-quinoa-bowl",
    brand: "轻食沙拉（Wagas/沙野/超能鹿等）",
    brandKeywords: [
      "轻食",
      "沙拉",
      "salad",
      "wagas",
      "沙野",
      "超能鹿",
      "大开沙界",
      "好色派",
      "gaga",
      "能量碗",
      "波奇",
    ],
    name: "香煎鸡胸藜麦能量碗（油醋汁另放）",
    category: "轻食沙拉",
    grams: 380,
    kcal: 435,
    proteinG: 38,
    carbsG: 45,
    fatG: 11.5,
    tip: "务必酱汁另放并避开焙煎芝麻酱/凯撒酱，用油醋汁蘸半包最省油",
    tags: ["高蛋白", "均衡", "酱汁另放"],
    source: "常见轻食能量碗实测称重配方均值",
  },
  {
    id: "chain-salad-beef-soba-bowl",
    brand: "轻食沙拉（Wagas/沙野/超能鹿等）",
    brandKeywords: [
      "轻食",
      "沙拉",
      "salad",
      "wagas",
      "沙野",
      "超能鹿",
      "大开沙界",
      "好色派",
      "能量碗",
      "波奇",
    ],
    name: "低温慢煮瘦牛肉荞麦面碗（少酱）",
    category: "轻食沙拉",
    grams: 390,
    kcal: 468,
    proteinG: 35,
    carbsG: 54,
    fatG: 12.5,
    tip: "训练日优质低 GI 碳水+红肉蛋白组合，选油醋/日式和风汁",
    tags: ["训练日友好", "高蛋白", "低GI"],
    source: "常见轻食荞麦面碗实测称重配方均值",
  },

  // ---- 清汤麻辣烫（杨国福 / 张亮 / 麻辣烫） ----
  {
    id: "chain-malatang-clear-high-protein",
    brand: "麻辣烫（清汤/番茄汤自选）",
    brandKeywords: ["麻辣烫", "杨国福", "张亮", "刘文祥", "小谷姐姐"],
    name: "清汤/番茄汤高蛋白组合（瘦牛肉/虾+豆腐+绿叶菜+魔芋，不喝汤）",
    category: "麻辣烫",
    grams: 480,
    kcal: 398,
    proteinG: 34,
    carbsG: 34,
    fatG: 13.8,
    tip: "严禁麻酱/红油辣汤/油条响铃卷/蟹柳丸子，选清汤或番茄汤+醋+蒜泥小米辣",
    tags: ["高蛋白", "自选控油", "避坑麻酱"],
    source: "CFCT 第6版分项称重汇总（瘦肉120g+北豆腐100g+蔬菜200g+魔芋60g）",
  },

  // ---- 粤式烧腊/蒸煮简餐 ----
  {
    id: "chain-cantonese-white-cut-chicken",
    brand: "粤式烧腊/港式简餐",
    brandKeywords: ["烧腊", "白切鸡", "茶餐厅", "粤菜", "烧鹅", "猪脚饭", "港式"],
    name: "白切鸡去皮配白灼菜心半份饭",
    category: "粤式简餐",
    grams: 360,
    kcal: 452,
    proteinG: 36,
    carbsG: 50,
    fatG: 12,
    tip: "白切鸡/豉油鸡去皮且姜葱油只蘸少许，避开叉烧肥边、脆皮烧肉与猪脚",
    tags: ["高蛋白", "去皮控油", "白灼蔬菜"],
    source: "CFCT 第6版白切鸡去皮+白灼菜心+白米饭基准",
  },
] as const;

export function toChainItem(entry: EvergreenChainCatalogEntry): ChainItem {
  return {
    id: entry.id,
    brand: entry.brand,
    name: entry.name,
    category: entry.category,
    grams: entry.grams,
    kcal: entry.kcal,
    proteinG: entry.proteinG,
    carbsG: entry.carbsG,
    fatG: entry.fatG,
    tip: entry.tip,
  };
}

/**
 * Backward-compatible mapping from historical server/mock chain item IDs
 * (e.g. `chain_mcd_01`, `chain-mcd-1`) to canonical `@diet/domain` IDs.
 */
export const LEGACY_CHAIN_ITEM_ID_MAP: Readonly<Record<string, string>> = Object.freeze({
  chain_mcd_01: "chain-mcd-grilled-chicken-nosauce",
  "chain-mcd-1": "chain-mcd-grilled-chicken-nosauce",
  chain_mcd_02: "chain-mcd-spicy-chicken",
  chain_mcd_03: "chain-mcd-corn-cup-large",
  chain_mcd_04: "chain-mcd-grilled-chicken-std",
  chain_sub_01: "chain-subway-6in-chicken-nosauce",
  chain_sub_02: "chain-subway-6in-beef-nosauce",
  chain_kfc_01: "chain-kfc-orleans-grilled",
  chain_kfc_02: "chain-kfc-tender-beef-wrap",
  chain_kfc_03: "chain-kfc-original-chicken-skinless",
  chain_cvs_01: "chain-cvs-chicken-breast-100g",
  chain_cvs_02: "chain-cvs-tea-egg",
  chain_cvs_03: "chain-cvs-tuna-onigiri",
  chain_cvs_04: "chain-cvs-oden-radish-konjac",
  chain_cvs_05: "chain-cvs-grilled-drumstick-skinless",
  chain_lkn_01: "chain-luckin-americano-nosugar",
  chain_lkn_02: "chain-luckin-coconut-latte-nosugar",
  chain_lkn_03: "chain-luckin-latte-skim-nosugar",
  chain_shx_01: "chain-shaxian-chicken-leg-rice",
  chain_shx_02: "chain-shaxian-steamed-dumplings",
  chain_csb_01: "chain-chaoshan-diaolong",
  chain_csb_02: "chain-chaoshan-beef-balls",
  chain_sld_01: "chain-salad-chicken-quinoa-bowl",
  chain_sld_02: "chain-salad-beef-soba-bowl",
  chain_mlt_01: "chain-malatang-clear-high-protein",
  chain_cf_01: "chain-cantonese-white-cut-chicken",
  chain_cf_02: "chain-cantonese-white-cut-chicken",
  chain_gd_01: "chain-cantonese-white-cut-chicken",
  chain_jp_01: "chain-salad-chicken-quinoa-bowl",
});

/**
 * Resolves a canonical or legacy evergreen chain item ID (e.g. `chain_mcd_01`)
 * to its canonical `@diet/domain` ID.
 */
export function resolveCanonicalChainItemId(id: string | null | undefined): string {
  const raw = String(id ?? "").trim();
  if (!raw) return raw;
  return LEGACY_CHAIN_ITEM_ID_MAP[raw] ?? raw;
}

/**
 * Finds an evergreen chain catalog entry by either its canonical ID or a legacy ID.
 */
export function findEvergreenChainItemById(id: string | null | undefined): ChainItem | null {
  const canonicalId = resolveCanonicalChainItemId(id);
  if (!canonicalId) return null;
  const entry = EVERGREEN_CHAIN_ITEMS.find((item) => item.id === canonicalId);
  return entry ? toChainItem(entry) : null;
}

/**
 * 按店名与品类匹配内置 32 项长青连锁单品基准
 */
export function matchEvergreenChainItems(placeName: string, category = ""): ChainItem[] {
  const haystack = `${placeName} ${category}`.toLowerCase();
  const matched: ChainItem[] = [];
  for (const entry of EVERGREEN_CHAIN_ITEMS) {
    if (entry.brandKeywords.some((kw) => haystack.includes(kw.toLowerCase()))) {
      matched.push(toChainItem(entry));
    }
  }
  return matched;
}

export interface MacroBudget {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

/**
 * 计算单道菜品与当前剩余宏量预算的贴合分（0..100）
 *
 * 评分维度（确定性加权模型）：
 * - 热量预算贴合度（40 分）：处于剩余热量的 35%..100% 区间满分，超出预算按超额比例线性扣分；
 * - 蛋白覆盖效率（40 分）：蛋白供能占比（P*4/kcal）与对剩余蛋白缺口的覆盖率；
 * - 脂肪守纪度（20 分）：不超剩余脂肪预算满分，超出按超额比例扣分。
 */
export function computeDishFitScore(
  dish: { kcal: number; proteinG: number; carbsG: number; fatG: number },
  remaining: MacroBudget,
): number {
  const remKcal = Math.max(150, remaining.kcal);
  const remProtein = Math.max(15, remaining.proteinG);
  const remFat = Math.max(10, remaining.fatG);

  // 1. 热量契合度（0..40）
  let kcalScore: number;
  if (dish.kcal <= remKcal) {
    const ratio = dish.kcal / remKcal;
    if (ratio >= 0.35) {
      kcalScore = 40;
    } else {
      kcalScore = 22 + (ratio / 0.35) * 18;
    }
  } else {
    const overRatio = (dish.kcal - remKcal) / remKcal;
    kcalScore = Math.max(0, 40 - overRatio * 70);
  }

  // 2. 蛋白效率与缺口覆盖（0..40）
  const proteinEnergyShare = dish.kcal > 0 ? (dish.proteinG * 4) / dish.kcal : 0;
  const densityPts = Math.min(20, (proteinEnergyShare / 0.3) * 20); // >=30% 蛋白供能比得满分 20
  const coverageRatio = Math.min(1, dish.proteinG / Math.min(remProtein, 45));
  const coveragePts = coverageRatio * 20;
  const proteinScore = densityPts + coveragePts;

  // 3. 脂肪守纪度（0..20）
  let fatScore: number;
  if (dish.fatG <= remFat) {
    fatScore = 20;
  } else {
    const overFat = (dish.fatG - remFat) / remFat;
    fatScore = Math.max(0, 20 - overFat * 35);
  }

  return Math.max(0, Math.min(100, Math.round(kcalScore + proteinScore + fatScore)));
}

const HIGH_FITNESS_KEYWORDS = [
  "轻食",
  "沙拉",
  "salad",
  "wagas",
  "赛百味",
  "subway",
  "潮汕牛肉",
  "牛肉火锅",
  "鲜牛肉",
  "白切鸡",
  "蒸汽海鲜",
  "清蒸",
  "日料",
  "刺身",
  "寿司",
  "波奇",
  "poke",
  "全家",
  "罗森",
  "7-11",
  "7-eleven",
  "便利店",
  "沙县",
];

const MEDIUM_FITNESS_KEYWORDS = [
  "粤菜",
  "港式",
  "闽菜",
  "粥",
  "粉面",
  "云吞",
  "馄饨",
  "麦当劳",
  "肯德基",
  "kfc",
  "麻辣烫",
  "瑞幸",
  "星巴克",
  "咖啡",
  "汤包",
  "简餐",
  "快餐",
  "食堂",
];

const HEAVY_OIL_KEYWORDS = [
  "烧烤",
  "烤串",
  "烤肉",
  "炸鸡",
  "汉堡",
  "披萨",
  "pizza",
  "麻辣香锅",
  "水煮鱼",
  "酸菜鱼",
  "川菜",
  "湘菜",
  "重庆火锅",
  "四川火锅",
  "冒菜",
  "烤鱼",
  "小龙虾",
  "奶茶",
  "甜品",
  "蛋糕",
  "烘焙",
  "油条",
  "煎饼",
];

export interface BaseFitnessEstimate {
  fitnessScore: number;
  oilRating: PlaceOilRating;
  summary: string;
  recommendedDishes: string[];
  avoidTips: string[];
}

/**
 * 为未去过的门店基于品类/店名/人均/距离/长青连锁命中计算确定性健身友好度（0..100）
 */
export function estimatePlaceFitness(params: {
  name: string;
  category: string;
  avgCostCny?: number | null;
  distanceM: number;
  budgetCny?: number | null;
  chainMatches?: readonly ChainItem[];
}): BaseFitnessEstimate {
  const text = `${params.name} ${params.category}`.toLowerCase();
  const chainMatches = params.chainMatches ?? [];

  let baseScore = 62;
  let oilRating: PlaceOilRating = "normal";
  let summary = "普通餐饮门店，点餐时优先清蒸/白灼/烤制瘦肉主菜，备注少油少酱。";
  let recommendedDishes = ["清蒸鱼/虾或瘦肉主菜", "白灼/清炒绿叶菜（少油）", "半份杂粮或白米饭"];
  let avoidTips = ["避开糖醋/红烧/干锅勾芡菜", "酱汁另放、不拌菜汤"];

  if (HIGH_FITNESS_KEYWORDS.some((kw) => text.includes(kw))) {
    baseScore = 84;
    oilRating = "light";
    summary = "高蛋白控油友好品类，容易凑出清晰宏量；注意酱汁另放即可稳控脂肪。";
    recommendedDishes = ["鸡胸/瘦牛肉/鱼虾主蛋白", "清汤或白灼蔬菜", "全麦/藜麦/半份米饭"];
    avoidTips = ["避开千岛酱/蛋黄酱/沙茶酱", "饮品只选无糖或纯茶"];
  } else if (HEAVY_OIL_KEYWORDS.some((kw) => text.includes(kw))) {
    baseScore = 44;
    oilRating = "heavy";
    summary = "偏重油或高脂品类，可优先挑纯瘦烤肉/清汤涮菜并过水去油，严格控主食与甜饮。";
    recommendedDishes = ["纯瘦肉/去皮禽肉/虾贝类", "清炒或凉拌绿叶菜", "无糖茶/气泡水"];
    avoidTips = ["避开裹粉油炸、肥牛五花与麻酱红油", "过热茶或清水涮油可降约 35% 附着油"];
  } else if (MEDIUM_FITNESS_KEYWORDS.some((kw) => text.includes(kw))) {
    baseScore = 68;
    oilRating = "normal";
    summary = "常见快餐/简餐门店，通过去皮、去酱和控主食量可轻松达标高蛋白餐。";
    recommendedDishes = ["去皮鸡腿/瘦肉/卤蛋组合", "焯水或清淡配菜"];
    avoidTips = ["去蛋黄酱/卤汁/花生酱", "炸物和含糖饮料不加点"];
  }

  // 连锁基准库命中加分（营养透明度高）
  if (chainMatches.length > 0) {
    baseScore += 8;
    recommendedDishes = chainMatches
      .slice(0, 3)
      .map((c) => `${c.name}（约 ${c.kcal} kcal / 蛋白 ${c.proteinG}g）`);
    avoidTips = [chainMatches[0].tip];
    summary = `命中连锁基准库（${chainMatches[0].brand}），热量与蛋白透明可控，推荐优先从基准单品点餐。`;
  }

  // 人均预算匹配微调（±5）
  if (params.budgetCny && params.budgetCny > 0 && params.avgCostCny && params.avgCostCny > 0) {
    if (params.avgCostCny <= params.budgetCny) {
      baseScore += 3;
    } else if (params.avgCostCny > params.budgetCny * 1.4) {
      baseScore -= 6;
    }
  }

  // 步行距离微调（≤500m +4，>2000m -4）
  if (params.distanceM <= 500) baseScore += 4;
  else if (params.distanceM > 2000) baseScore -= 4;

  const fitnessScore = Math.max(10, Math.min(98, Math.round(baseScore)));
  return { fitnessScore, oilRating, summary, recommendedDishes, avoidTips };
}

export interface RawNearbyPoi {
  poiId: string;
  name: string;
  category?: string;
  address?: string;
  lat: number;
  lng: number;
  distanceM?: number;
  avgCostCny?: number | null;
  businessHours?: string | null;
}

export interface RankNearbyPlacesInput {
  userLat: number;
  userLng: number;
  remainingBudget: MacroBudget;
  savedPlaces: readonly SavedPlace[];
  candidatePois: readonly RawNearbyPoi[];
  budgetCny?: number | null;
  maxRadiusM?: number;
}

export interface RankNearbyPlacesResult {
  savedPlaces: NearbyPlace[];
  discoveredPlaces: NearbyPlace[];
  places: NearbyPlace[];
}

function normalizePlaceName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s()（）·\-_]/g, "");
}

function bestFitScoreFromDishes(
  dishes: readonly Pick<PlaceDish, "kcal" | "proteinG" | "carbsG" | "fatG">[],
  remaining: MacroBudget,
): number | null {
  if (dishes.length === 0) return null;
  let best = 0;
  for (const dish of dishes) {
    const score = computeDishFitScore(dish, remaining);
    if (score > best) best = score;
  }
  return best;
}

/**
 * 好店置顶与附近门店综合匹配排序：
 * 1. 已去过并沉淀 dishes 的好店（visited: true）严格置顶，按与当前剩余宏量的贴合分 fitScore 降序排列；
 * 2. 未去过的门店结合长青连锁单品库、品类油度、人均预算与距离计算 fitnessScore / fitScore，供后续叠加 AI 推测；
 * 3. 即使未配置高德 Key（candidatePois 为空），仍按纯 GPS Haversine 球面距离返回 maxRadiusM 内的已存好店！
 */
export function rankNearbyPlaces(input: RankNearbyPlacesInput): RankNearbyPlacesResult {
  const maxRadiusM = input.maxRadiusM ?? 3000;
  const savedByPoiId = new Map<string, SavedPlace>();
  for (const sp of input.savedPlaces) {
    savedByPoiId.set(sp.poiId, sp);
  }

  const visitedOut: NearbyPlace[] = [];
  const discoveredOut: NearbyPlace[] = [];
  const consumedSavedIds = new Set<string>();

  const buildVisitedEntry = (
    sp: SavedPlace,
    distanceM: number,
    poiOverride?: RawNearbyPoi,
  ): NearbyPlace => {
    const chainMatches = matchEvergreenChainItems(sp.name, sp.category);
    const dishBest = bestFitScoreFromDishes(sp.dishes, input.remainingBudget);
    const chainBest = bestFitScoreFromDishes(chainMatches, input.remainingBudget);
    const distanceBonus = distanceM <= 500 ? 4 : distanceM <= 1200 ? 2 : 0;
    const rawFit = dishBest ?? chainBest ?? sp.fitnessScore;
    const fitScore = Math.max(0, Math.min(100, Math.round(rawFit + distanceBonus)));

    const aiSuggestion: PlaceAiSuggestion | null =
      sp.dishes.length > 0
        ? {
            summary: `已沉淀 ${sp.dishes.length} 道实测菜品，可直接一键复点记账。`,
            recommendedDishes: sp.dishes
              .slice(0, 3)
              .map((d) => `${d.name}（${d.kcal} kcal / 蛋白 ${d.proteinG}g）`),
            avoidTips: sp.note ? [sp.note] : [],
            source: "rule_fallback",
          }
        : chainMatches.length > 0
          ? {
              summary: `已收藏门店，命中 ${chainMatches[0].brand} 连锁基准单品。`,
              recommendedDishes: chainMatches
                .slice(0, 3)
                .map((c) => `${c.name}（${c.kcal} kcal / 蛋白 ${c.proteinG}g）`),
              avoidTips: [chainMatches[0].tip],
              source: "chain_db",
            }
          : null;

    return {
      poiId: sp.poiId,
      placeId: sp.id,
      name: sp.name,
      category: sp.category || poiOverride?.category || "餐饮",
      address: sp.address || poiOverride?.address || "",
      lat: sp.lat,
      lng: sp.lng,
      distanceM: round(distanceM, 0),
      avgCostCny: sp.avgCostCny ?? poiOverride?.avgCostCny ?? null,
      businessHours: sp.businessHours ?? poiOverride?.businessHours ?? null,
      visited: true,
      visitCount: sp.visitCount,
      lastVisitedAt: sp.lastVisitedAt ?? null,
      fitnessScore: sp.fitnessScore,
      fitScore,
      oilRating: sp.oilRating ?? null,
      note: sp.note ?? null,
      dishes: sp.dishes,
      chainMatches,
      aiSuggestion,
    };
  };

  // 处理高德周边候选门店
  for (const poi of input.candidatePois) {
    const distanceM =
      poi.distanceM !== undefined && Number.isFinite(poi.distanceM)
        ? Math.max(0, poi.distanceM)
        : haversineDistanceM(input.userLat, input.userLng, poi.lat, poi.lng);

    // 1. 优先精确匹配 poiId；2. 兜底匹配 80m 内同名已存门店
    let matchedSaved = savedByPoiId.get(poi.poiId);
    if (!matchedSaved) {
      const normPoiName = normalizePlaceName(poi.name);
      matchedSaved = input.savedPlaces.find(
        (sp) =>
          !consumedSavedIds.has(sp.id) &&
          normalizePlaceName(sp.name) === normPoiName &&
          haversineDistanceM(sp.lat, sp.lng, poi.lat, poi.lng) <= 80,
      );
    }

    if (matchedSaved) {
      if (!consumedSavedIds.has(matchedSaved.id)) {
        consumedSavedIds.add(matchedSaved.id);
        visitedOut.push(buildVisitedEntry(matchedSaved, distanceM, poi));
      }
      continue;
    }

    const category = poi.category ?? "餐饮";
    const chainMatches = matchEvergreenChainItems(poi.name, category);
    const est = estimatePlaceFitness({
      name: poi.name,
      category,
      avgCostCny: poi.avgCostCny ?? null,
      distanceM,
      budgetCny: input.budgetCny,
      chainMatches,
    });
    const chainBest = bestFitScoreFromDishes(chainMatches, input.remainingBudget);
    const fitScore =
      chainBest !== null
        ? Math.max(0, Math.min(100, Math.round(chainBest * 0.65 + est.fitnessScore * 0.35)))
        : est.fitnessScore;

    discoveredOut.push({
      poiId: poi.poiId,
      placeId: null,
      name: poi.name,
      category,
      address: poi.address ?? "",
      lat: poi.lat,
      lng: poi.lng,
      distanceM: round(distanceM, 0),
      avgCostCny: poi.avgCostCny ?? null,
      businessHours: poi.businessHours ?? null,
      visited: false,
      visitCount: 0,
      lastVisitedAt: null,
      fitnessScore: est.fitnessScore,
      fitScore,
      oilRating: null,
      note: null,
      dishes: [],
      chainMatches,
      aiSuggestion: {
        summary: est.summary,
        recommendedDishes: est.recommendedDishes,
        avoidTips: est.avoidTips,
        source: chainMatches.length > 0 ? "chain_db" : "rule_fallback",
      },
    });
  }

  // 补齐未在高德本次返回中出现、但距当前位置 ≤ maxRadiusM 的已存好店（含无高德 Key 优雅降级场景）
  for (const sp of input.savedPlaces) {
    if (consumedSavedIds.has(sp.id)) continue;
    const distanceM = haversineDistanceM(input.userLat, input.userLng, sp.lat, sp.lng);
    if (distanceM <= maxRadiusM) {
      consumedSavedIds.add(sp.id);
      visitedOut.push(buildVisitedEntry(sp, distanceM));
    }
  }

  // 置顶区按 fitScore ↓ → visitCount ↓ → distanceM ↑
  visitedOut.sort((a, b) => {
    if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
    if (b.visitCount !== a.visitCount) return b.visitCount - a.visitCount;
    return a.distanceM - b.distanceM;
  });

  // 探索区按 fitScore ↓ → fitnessScore ↓ → distanceM ↑
  discoveredOut.sort((a, b) => {
    if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
    if (b.fitnessScore !== a.fitnessScore) return b.fitnessScore - a.fitnessScore;
    return a.distanceM - b.distanceM;
  });

  return {
    savedPlaces: visitedOut,
    discoveredPlaces: discoveredOut,
    places: [...visitedOut, ...discoveredOut],
  };
}
