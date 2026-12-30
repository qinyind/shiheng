#!/usr/bin/env node
/**
 * 食衡 Meal Meter v2 — 多源权威食物库 ETL 导入与物理清洗脚本
 *
 * 支持数据源：
 * 1. CFCT 第6版开源修正版 (`*_fixed.json` / `*_fixed.csv`, China Food Composition Tables 6th ed.)
 * 2. 台湾食药署 TFDA 食品营养成分资料库 OGDL (`json` / `csv`)
 * 3. USDA FoodData Central Foundation / SR Legacy (`json` / `csv`)
 *
 * 自动清洗与质量门槛：
 * - 自动识别能量单位（kJ vs kcal），统一按 1 kcal = 4.184 kJ 换算为 kcal
 * - 从食物名称/描述严格解析生熟态（raw / cooked_* / dried / ready_to_eat），禁止混并不同生熟态
 * - 自动执行 Atwater 能量守恒核验（4P+4C+9F 偏差 > 25% 或三大营养素之和 > 105g/100g 自动剔除并记录清洗报告）
 * - 支持合并输出标准 CanonicalFood JSON，或生成 PostgreSQL `canonical_foods` UPSERT SQL
 *
 * 用法示例：
 *   node scripts/import-food-catalog.mjs \
 *     --cfct ./cfct6_fixed.json \
 *     --tfda ./tfda_ogdl.json \
 *     --usda ./usda_foundation.json \
 *     --out ./packages/domain/data/canonical-foods-imported.json \
 *     --report ./catalog-etl-report.json
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const KJ_PER_KCAL = 4.184;
const ATWATER_MAX_DEVIATION = 0.25;
const MAX_MACRO_SUM_PER_100G = 105;

function round(val, digits = 1) {
  const p = 10 ** digits;
  return Math.round(val * p) / p;
}

function parseNumeric(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/,/g, "");
  if (
    !cleaned ||
    cleaned === "-" ||
    cleaned === "—" ||
    cleaned === "Tr" ||
    cleaned === "tr" ||
    cleaned === "微量"
  ) {
    return cleaned === "Tr" || cleaned === "tr" || cleaned === "微量" ? 0 : null;
  }
  const match = cleaned.match(/^-?\d+(\.\d+)?/);
  if (!match) return null;
  const n = Number(match[0]);
  return Number.isFinite(n) ? n : null;
}

/**
 * 简单且支持双引号转义的 RFC 4180 CSV 解析器（无外部依赖）
 */
export function parseCsv(content) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  const text = content.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== "")) rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((cells) => {
    const obj = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = cells[i] ?? "";
    }
    return obj;
  });
}

/**
 * 严格生熟态推断（保留生熟语义，不剥离生熟关键词）
 */
export function inferFoodState(name, explicitState) {
  const validStates = new Set([
    "raw",
    "cooked_boiled",
    "cooked_steamed",
    "cooked_stirfried",
    "cooked_baked",
    "cooked_fried",
    "dried",
    "ready_to_eat",
  ]);
  if (explicitState && validStates.has(explicitState)) return explicitState;

  const s = String(name || "").toLowerCase();
  if (
    /(油炸|炸鸡|炸薯|油条|油豆腐|豆泡|deep.?fried|breaded.*fried|\bfried\b)/i.test(s) &&
    !/(stir.?fried|pan.?fried)/i.test(s)
  ) {
    return "cooked_fried";
  }
  if (/(清炒|爆炒|小炒|炒饭|炒蛋|炒面|煎蛋|滑蛋|stir.?fried|sauteed|pan.?fried)/i.test(s)) {
    return "cooked_stirfried";
  }
  if (/(烘烤|烤红薯|烤鸡|烤鸭|煎烤|烤地瓜|baked|roasted|broiled|grilled)/i.test(s)) {
    return "cooked_baked";
  }
  if (/(清蒸|蒸饭|米饭|馒头|包子|花卷|蒸蛋|蒸红薯|蒸土豆|steamed)/i.test(s)) {
    return "cooked_steamed";
  }
  if (/(水煮|白灼|卤|炖|焖|涮|煮面|粥|水饺|云吞|boiled|poached|braised|stewed|cooked)/i.test(s)) {
    return "cooked_boiled";
  }
  if (
    /(干|粉|面条|挂面|意面|燕麦片|腐竹|木耳干|牛肉干|dried|dehydrated|powder|uncooked.*dry|pasta, dry)/i.test(
      s,
    )
  ) {
    return "dried";
  }
  if (
    /(即食|酸奶|牛奶|豆浆|奶酪|芝士|吐司|面包|贝果|罐头|酱油|蚝油|食用油|橄榄油|花生酱|坚果|巴旦木|核桃|咖啡|奶茶|yogurt|milk|cheese|bread|bagel|canned|oil|sauce|ready)/i.test(
      s,
    )
  ) {
    return "ready_to_eat";
  }
  return "raw";
}

export function inferCategory(name, rawCategory = "") {
  const text = `${name} ${rawCategory}`.toLowerCase();
  if (/(鸡|鸭|鹅|火鸡|禽|chicken|turkey|duck|poultry)/i.test(text)) return "poultry";
  if (/(牛|猪|羊|肉|肝|排骨|beef|pork|lamb|steak)/i.test(text)) return "red_meat";
  if (
    /(鱼|虾|蟹|贝|鱿鱼|牡蛎|生蚝|金枪鱼|三文鱼|fish|shrimp|salmon|cod|tuna|squid|seafood)/i.test(
      text,
    )
  )
    return "seafood";
  if (/(蛋|egg)/i.test(text)) return "egg";
  if (/(豆腐|豆干|腐竹|千张|百叶|豆泡|tofu|yuba)/i.test(text)) return "soy_tofu";
  if (/(奶|酸奶|乳清|芝士|干酪|milk|yogurt|cheese|whey|dairy)/i.test(text)) return "dairy";
  if (/(挂面|面条|意面|荞麦面|米粉|米线|noodle|pasta|soba|vermicelli)/i.test(text)) return "noodle";
  if (/(红薯|紫薯|番薯|地瓜|土豆|马铃薯|山药|芋头|南瓜|sweet potato|potato|yam|taro)/i.test(text))
    return "tuber";
  if (
    /(米|燕麦|藜麦|馒头|吐司|面包|贝果|玉米|粥|rice|oat|quinoa|wheat|bread|corn|grain)/i.test(text)
  )
    return "grain";
  if (/(菇|木耳|菌|mushroom|fungus|shiitake)/i.test(text)) return "mushroom";
  if (/(毛豆|鹰嘴豆|黄豆|红豆|绿豆|黑豆|bean|lentil|chickpea|edamame|legume)/i.test(text))
    return "legume";
  if (/(坚果|巴旦木|核桃|腰果|花生酱|奇亚籽|almond|walnut|cashew|peanut|nut|seed)/i.test(text))
    return "nut_seed";
  if (/(植物油|橄榄油|菜籽油|花生油|食用油|猪油|黄油|olive oil|cooking oil|butter)/i.test(text))
    return "oil_fat";
  if (/(生抽|酱油|蚝油|醋|辣椒油|芝麻酱|soy sauce|vinegar|condiment)/i.test(text))
    return "condiment";
  if (/(咖啡|豆浆|燕麦奶|奶茶|茶|饮|coffee|tea|beverage|drink)/i.test(text)) return "beverage";
  if (
    /(苹果|香蕉|蓝莓|草莓|橙|柚|桃|梨|西瓜|葡萄|猕猴桃|牛油果|火龙果|apple|banana|berry|fruit|avocado)/i.test(
      text,
    )
  )
    return "fruit";
  if (/(水饺|包子|蛋白棒|云吞|dumpling|bar)/i.test(text)) return "snack_prepared";
  return "vegetable";
}

export function inferPorosity(name, category) {
  const s = String(name || "").toLowerCase();
  if (/(茄子|豆泡|油豆腐|香菇|腐竹|挂糊|油炸|eggplant|tofu puff|shiitake)/i.test(s))
    return "sponge";
  if (
    /(炒蛋|鸡蛋|豆腐|西葫芦|青椒|番茄|土豆|胡萝卜|杏鲍菇|金针菇|炒饭|egg|tofu|tomato|zucchini)/i.test(
      s,
    )
  )
    return "medium";
  if (
    category === "poultry" ||
    category === "red_meat" ||
    category === "seafood" ||
    category === "vegetable"
  ) {
    return "dense";
  }
  return "none";
}

/**
 * Atwater 能量与异常值清洗门禁（ETL 批处理阶段）
 */
export function validateAndCleanRecord(record) {
  const issues = [];
  const { per100g } = record;
  if (
    !record.nameZh ||
    per100g.kcal === null ||
    per100g.proteinG === null ||
    per100g.carbsG === null ||
    per100g.fatG === null
  ) {
    return { valid: false, reasons: ["MISSING_CORE_NUTRIENT"] };
  }
  if (per100g.kcal < 0 || per100g.proteinG < 0 || per100g.carbsG < 0 || per100g.fatG < 0) {
    return { valid: false, reasons: ["NEGATIVE_NUTRIENT"] };
  }

  const macroSum = per100g.proteinG + per100g.carbsG + per100g.fatG;
  if (macroSum > MAX_MACRO_SUM_PER_100G) {
    issues.push("MACRO_SUM_EXCEEDS_100G");
  }
  if (per100g.kcal > 920) {
    issues.push("KCAL_EXCEEDS_PURE_FAT");
  }

  const expectedAtwater = 4 * per100g.proteinG + 4 * per100g.carbsG + 9 * per100g.fatG;
  let deviation = 0;
  if (per100g.kcal > 10 || expectedAtwater > 10) {
    deviation = Math.abs(per100g.kcal - expectedAtwater) / Math.max(expectedAtwater, 20);
  }
  if (deviation > ATWATER_MAX_DEVIATION) {
    issues.push(`ATWATER_DEVIATION_${round(deviation * 100, 1)}PCT`);
  }

  if (issues.length > 0) {
    return { valid: false, reasons: issues };
  }

  const ediblePct =
    record.ediblePct !== null && record.ediblePct > 0 && record.ediblePct <= 100
      ? round(record.ediblePct, 0)
      : 100;

  return {
    valid: true,
    cleaned: {
      ...record,
      ediblePct,
      per100g: {
        kcal: round(per100g.kcal, 1),
        proteinG: round(per100g.proteinG, 2),
        carbsG: round(per100g.carbsG, 2),
        fatG: round(per100g.fatG, 2),
        ...(per100g.fiberG !== null && per100g.fiberG !== undefined && per100g.fiberG >= 0
          ? { fiberG: round(per100g.fiberG, 2) }
          : {}),
        ...(per100g.sodiumMg !== null && per100g.sodiumMg !== undefined && per100g.sodiumMg >= 0
          ? { sodiumMg: round(per100g.sodiumMg, 1) }
          : {}),
      },
    },
  };
}

/**
 * 解析 CFCT 第6版开源修正版 (`*_fixed.json` / `*_fixed.csv`)
 */
export function normalizeCfct6Record(raw, idx) {
  const nameZh = String(raw.foodName ?? raw.name ?? raw["食物名称"] ?? raw.food_name ?? "").trim();
  const code = String(raw.foodCode ?? raw.code ?? raw["食物编码"] ?? idx).trim();
  const category = inferCategory(nameZh, raw.category ?? raw["食物分类"] ?? "");
  const state = inferFoodState(nameZh, raw.state);

  const energyKcal = parseNumeric(
    raw.energyKCal ?? raw.energy_kcal ?? raw.kcal ?? raw["能量(千卡)"] ?? raw["能量"],
  );
  const energyKj = parseNumeric(raw.energyKJ ?? raw.energy_kj ?? raw["能量(千焦)"]);
  const kcal = energyKcal !== null ? energyKcal : energyKj !== null ? energyKj / KJ_PER_KCAL : null;

  return {
    id: `cfct6-${code.replace(/[^a-zA-Z0-9_-]/g, "-")}`,
    nameZh,
    nameEn: raw.nameEn ? String(raw.nameEn).trim() : undefined,
    aliases: Array.isArray(raw.aliases) ? raw.aliases : [],
    category,
    state,
    weightBasis: "edible",
    ediblePct: parseNumeric(raw.edible ?? raw.ediblePct ?? raw["可食部"] ?? 100),
    porosityClass: inferPorosity(nameZh, category),
    source: "cfct6",
    sourceTier: 1,
    sourceRef: `CFCT6-${code}`,
    barcode: null,
    per100g: {
      kcal,
      proteinG: parseNumeric(raw.protein ?? raw.proteinG ?? raw["蛋白质"]),
      carbsG: parseNumeric(raw.CHO ?? raw.carbohydrate ?? raw.carbsG ?? raw["碳水化合物"]),
      fatG: parseNumeric(raw.fat ?? raw.fatG ?? raw["脂肪"]),
      fiberG: parseNumeric(raw.dietaryFiber ?? raw.fiberG ?? raw["膳食纤维"]),
      sodiumMg: parseNumeric(raw.Na ?? raw.sodiumMg ?? raw["钠"]),
    },
    servingUnitName: null,
    servingGrams: null,
  };
}

/**
 * 解析台湾食药署 TFDA 食品营养成分资料库 OGDL (`json` / `csv`)
 */
export function normalizeTfdaRecord(raw, idx) {
  const nameZh = String(
    raw["樣品名稱"] ?? raw["样品名称"] ?? raw.sampleName ?? raw.name ?? "",
  ).trim();
  const code = String(raw["整合編號"] ?? raw["整合编号"] ?? raw.id ?? idx).trim();
  const rawCat = String(raw["食品分類"] ?? raw["食品分类"] ?? raw.category ?? "");
  const category = inferCategory(nameZh, rawCat);
  const state = inferFoodState(nameZh, raw.state);

  const aliases = String(raw["俗名"] ?? raw.aliases ?? "")
    .split(/[,，、;；]/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    id: `tfda-${code.replace(/[^a-zA-Z0-9_-]/g, "-")}`,
    nameZh,
    nameEn: raw["樣品英文名稱"] ? String(raw["樣品英文名稱"]).trim() : undefined,
    aliases,
    category,
    state,
    weightBasis: "edible",
    ediblePct: parseNumeric(raw["可食部"] ?? raw.ediblePct ?? 100),
    porosityClass: inferPorosity(nameZh, category),
    source: "tfda",
    sourceTier: 1,
    sourceRef: `TFDA-${code}`,
    barcode: null,
    per100g: {
      kcal: parseNumeric(
        raw["修正熱量(kcal)"] ?? raw["熱量(kcal)"] ?? raw["热量(kcal)"] ?? raw.kcal,
      ),
      proteinG: parseNumeric(raw["粗蛋白(g)"] ?? raw["蛋白质(g)"] ?? raw.proteinG),
      carbsG: parseNumeric(raw["總碳水化合物(g)"] ?? raw["碳水化合物(g)"] ?? raw.carbsG),
      fatG: parseNumeric(raw["粗脂肪(g)"] ?? raw["脂肪(g)"] ?? raw.fatG),
      fiberG: parseNumeric(raw["膳食纖維(g)"] ?? raw.fiberG),
      sodiumMg: parseNumeric(raw["鈉(mg)"] ?? raw.sodiumMg),
    },
    servingUnitName: null,
    servingGrams: null,
  };
}

/**
 * 解析 USDA FoodData Central (Foundation / SR Legacy JSON)
 */
export function normalizeUsdaRecord(raw, idx, source = "usda_foundation") {
  const desc = String(raw.description ?? raw.nameEn ?? raw.name ?? "").trim();
  const fdcId = String(raw.fdcId ?? raw.id ?? idx).trim();
  const foodNutrients = Array.isArray(raw.foodNutrients) ? raw.foodNutrients : [];

  const getNutrient = (numbers, names) => {
    for (const item of foodNutrients) {
      const num = String(item.nutrient?.number ?? item.number ?? "");
      const nName = String(item.nutrient?.name ?? item.name ?? "").toLowerCase();
      const unit = String(item.nutrient?.unitName ?? item.unitName ?? "").toLowerCase();
      if (numbers.includes(num) || names.some((k) => nName.includes(k))) {
        const val = parseNumeric(item.amount ?? item.value);
        if (val !== null) {
          if (unit === "kj") return val / KJ_PER_KCAL;
          return val;
        }
      }
    }
    return null;
  };

  const kcal =
    getNutrient(["208", "957", "958"], ["energy (atwater general)", "energy"]) ??
    parseNumeric(raw.kcal);
  const proteinG = getNutrient(["203"], ["protein"]) ?? parseNumeric(raw.proteinG);
  const carbsG = getNutrient(["205"], ["carbohydrate, by difference"]) ?? parseNumeric(raw.carbsG);
  const fatG = getNutrient(["204"], ["total lipid"]) ?? parseNumeric(raw.fatG);
  const fiberG = getNutrient(["291"], ["fiber, total dietary"]) ?? parseNumeric(raw.fiberG);
  const sodiumMg = getNutrient(["307"], ["sodium"]) ?? parseNumeric(raw.sodiumMg);

  const category = inferCategory(desc, raw.foodCategory?.description ?? "");
  const state = inferFoodState(desc, raw.state);

  return {
    id: `${source === "usda_sr_legacy" ? "usda-sr" : "usda-fnd"}-${fdcId}`,
    nameZh: raw.nameZh ? String(raw.nameZh).trim() : desc,
    nameEn: desc,
    aliases: [],
    category,
    state,
    weightBasis: "edible",
    ediblePct: 100,
    porosityClass: inferPorosity(desc, category),
    source,
    sourceTier: 2,
    sourceRef: `FDC-${fdcId}`,
    barcode: null,
    per100g: { kcal, proteinG, carbsG, fatG, fiberG, sodiumMg },
    servingUnitName: null,
    servingGrams: null,
  };
}

function loadRowsFromFile(filePath) {
  const abs = resolve(filePath);
  const raw = readFileSync(abs, "utf8");
  if (abs.toLowerCase().endsWith(".csv")) {
    return parseCsv(raw);
  }
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.FoundationFoods)) return parsed.FoundationFoods;
  if (Array.isArray(parsed.SRLegacyFoods)) return parsed.SRLegacyFoods;
  if (Array.isArray(parsed.records)) return parsed.records;
  if (Array.isArray(parsed.data)) return parsed.data;
  return [];
}

/**
 * 批量运行多源清洗、Atwater 门禁与去重（同 nameZh + state 保留最高优先级 Tier）
 */
export function runFoodCatalogEtl(sources) {
  const accepted = [];
  const rejected = [];

  const processBatch = (rows, normalizer, sourceLabel) => {
    rows.forEach((row, idx) => {
      const normalized = normalizer(row, idx);
      const check = validateAndCleanRecord(normalized);
      if (check.valid) {
        accepted.push(check.cleaned);
      } else {
        rejected.push({
          source: sourceLabel,
          id: normalized.id,
          nameZh: normalized.nameZh,
          reasons: check.reasons,
        });
      }
    });
  };

  if (sources.cfct6) processBatch(sources.cfct6, normalizeCfct6Record, "cfct6");
  if (sources.tfda) processBatch(sources.tfda, normalizeTfdaRecord, "tfda");
  if (sources.usdaFoundation) {
    processBatch(
      sources.usdaFoundation,
      (r, i) => normalizeUsdaRecord(r, i, "usda_foundation"),
      "usda_foundation",
    );
  }
  if (sources.usdaSrLegacy) {
    processBatch(
      sources.usdaSrLegacy,
      (r, i) => normalizeUsdaRecord(r, i, "usda_sr_legacy"),
      "usda_sr_legacy",
    );
  }

  // 严格按 (nameZh, state) 去重：绝不把不同生熟态合并成一条！
  const dedupedMap = new Map();
  for (const item of accepted) {
    const key = `${item.nameZh.trim().toLowerCase()}::${item.state}`;
    const existing = dedupedMap.get(key);
    if (!existing || item.sourceTier < existing.sourceTier) {
      dedupedMap.set(key, item);
    }
  }

  const items = [...dedupedMap.values()];
  return {
    items,
    report: {
      totalInput: accepted.length + rejected.length,
      acceptedCount: accepted.length,
      dedupedCount: items.length,
      rejectedCount: rejected.length,
      rejectedSamples: rejected.slice(0, 50),
    },
  };
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--") && i + 1 < argv.length) {
      args[token.slice(2)] = argv[++i];
    }
  }
  return args;
}

function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.cfct && !args.tfda && !args.usda && !args["usda-sr"]) {
    console.log(
      "Usage: node scripts/import-food-catalog.mjs [--cfct <file>] [--tfda <file>] [--usda <file>] [--usda-sr <file>] --out <output.json> [--report <report.json>]",
    );
    process.exit(0);
  }

  const sources = {
    cfct6: args.cfct ? loadRowsFromFile(args.cfct) : undefined,
    tfda: args.tfda ? loadRowsFromFile(args.tfda) : undefined,
    usdaFoundation: args.usda ? loadRowsFromFile(args.usda) : undefined,
    usdaSrLegacy: args["usda-sr"] ? loadRowsFromFile(args["usda-sr"]) : undefined,
  };

  const result = runFoodCatalogEtl(sources);
  const outPath = resolve(args.out ?? "canonical-foods-imported.json");
  writeFileSync(outPath, `${JSON.stringify(result.items, null, 2)}\n`, "utf8");

  if (args.report) {
    writeFileSync(resolve(args.report), `${JSON.stringify(result.report, null, 2)}\n`, "utf8");
  }

  console.log(
    `[food-etl] input=${result.report.totalInput} accepted=${result.report.acceptedCount} deduped=${result.report.dedupedCount} rejected=${result.report.rejectedCount} -> ${outPath}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
