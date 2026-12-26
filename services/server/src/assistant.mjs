import { createHash } from "node:crypto";
import { DEFAULT_AI_TIMEOUT_MS } from "./config.mjs";
import {
  DECIDE_MODES,
  FOOD_STATES,
  MEAL_SLOTS,
  POROSITY_CLASSES,
  WEIGHT_BASES,
  normalizeOilSelection,
  round1,
  sumMealItems,
  verifyGb28050Label,
  verifyMealItem,
} from "./nutritionDomain.mjs";

export function buildInputHash(kind, parts) {
  const hash = createHash("sha256").update(`v2:${kind}\0`);
  for (const part of parts) {
    if (Buffer.isBuffer(part)) {
      hash.update(part);
    } else {
      hash.update(String(part ?? ""));
    }
    hash.update("\0");
  }
  return hash.digest("hex");
}

function bufferToDataUrl(buffer, mime) {
  if (!buffer || buffer.length === 0) return "";
  const safeMime = /^image\/(jpeg|png|webp)$/.test(mime) ? mime : "image/jpeg";
  return `data:${safeMime};base64,${buffer.toString("base64")}`;
}

function extractTextFromCompletion(response) {
  if (typeof response?.output_text === "string" && response.output_text.trim()) return response.output_text;
  const chat = response?.choices?.[0]?.message;
  if (chat) {
    if (typeof chat.content === "string" && chat.content.trim()) return chat.content;
    if (Array.isArray(chat.content)) {
      const joined = chat.content.map((c) => (typeof c?.text === "string" ? c.text : "")).join("");
      if (joined.trim()) return joined;
    }
    if (typeof chat.reasoning_content === "string" && chat.reasoning_content.trim()) return chat.reasoning_content;
  }
  for (const item of response?.output || []) {
    for (const content of item.content || []) {
      if (content.type === "output_text" && content.text) return content.text;
    }
  }
  return "";
}

export function parseJsonObject(text) {
  const trimmed = String(text || "").trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : trimmed).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("AI 未返回可用 JSON 结果");
  return JSON.parse(candidate.slice(start, end + 1));
}

function composeSignal(externalSignal, timeoutMs = DEFAULT_AI_TIMEOUT_MS) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return externalSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : timeoutSignal;
}

async function callChatCompletion({
  messages,
  apiKey,
  model,
  baseURL,
  timeoutMs = DEFAULT_AI_TIMEOUT_MS,
  maxTokens = 1800,
  fetchImpl = fetch,
  signal,
}) {
  const completionsURL = `${baseURL.replace(/\/+$/, "")}/chat/completions`;
  const upstream = await fetchImpl(completionsURL, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: maxTokens,
      reasoning_effort: "none",
      thinking: { type: "disabled" },
    }),
    signal: composeSignal(signal, timeoutMs),
  });
  const raw = await upstream.text();
  let body = null;
  try {
    body = JSON.parse(raw);
  } catch {
    body = null;
  }
  if (!upstream.ok) {
    throw new Error(body?.error?.message || `AI 服务暂时不可用（${upstream.status}）`);
  }
  const text = extractTextFromCompletion(body);
  if (!text) throw new Error("AI 未返回可用结果");
  return text;
}

function capTwoLines(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return "已根据今日剩余预算为你挑好方案，直接选一项最顺手的。";
  return lines.slice(0, 2).join("\n").slice(0, 220);
}

// ---------------------------------------------------------------------------
// 1. Parse Meal (AI Decomposition -> Authoritative Lookup + Yield + Oil + Gates)
// ---------------------------------------------------------------------------

export async function parseMealWithAI({
  description = "",
  imageBuffer = null,
  imageMime = "image/jpeg",
  mealSlot = "lunch",
  oilTier = "normal",
  rinsed = false,
  userMemory = "",
  userID,
  repository,
  apiKey,
  model,
  baseURL,
  timeoutMs = DEFAULT_AI_TIMEOUT_MS,
  fetchImpl = fetch,
  signal,
}) {
  const normalizedOil = normalizeOilSelection(oilTier, rinsed);
  const safeSlot = MEAL_SLOTS.includes(mealSlot) ? mealSlot : "lunch";
  const memoryBlock = userMemory
    ? `\n【用户个人饮食记忆（估算份量与偏好时必须参考）】\n${userMemory.slice(0, 300)}\n`
    : "";

  const prompt = `你是食衡内置营养助手。将用户实际吃下的餐食拆解为可独立核验的基础食材（禁止合并成一道模糊菜名）。
${memoryBlock}
要求：
1. 每种食材必须给出准确的生熟状态 state，仅限以下 8 枚举之一：${FOOD_STATES.join(" | ")}。
2. 给出重量基准 weightBasis：edible（可食部净重）或 as_purchased（带皮/带骨毛重）。
3. 给出吸油孔隙分级 porosityClass：none（米饭/饮品/纯油）、dense（瘦肉/绿叶菜）、medium（炒蛋/常规炒菜）、sponge（茄子/油豆泡/挂糊油炸）。
4. 给出该份食材的实际克重 grams 与你独立的营养估算（kcal、proteinG、carbsG、fatG），后续程序会回查权威食物库、生熟得率表与二维吸油矩阵做交叉验算。
5. 只返回一个 JSON 对象（无 Markdown 代码块），字段：
{
  "title": "简短菜名",
  "confidence": "low"|"medium"|"high",
  "summary": "一句人话总结（不超过60字）",
  "ingredients": [
    { "name": "基础食材名", "state": "cooked_stirfried", "weightBasis": "edible", "grams": 150, "porosityClass": "dense", "kcal": 240, "proteinG": 38, "carbsG": 1, "fatG": 8 }
  ]
}

用户文字描述：${description || "未提供文字，请根据图片识别拆解。"}`;

  const imageDataURL = bufferToDataUrl(imageBuffer, imageMime);
  const content = imageDataURL
    ? [
        { type: "text", text: prompt },
        { type: "image_url", image_url: { url: imageDataURL } },
      ]
    : prompt;

  const text = await callChatCompletion({
    messages: [{ role: "user", content }],
    apiKey,
    model,
    baseURL,
    timeoutMs,
    maxTokens: 1800,
    fetchImpl,
    signal,
  });

  const parsed = parseJsonObject(text);
  const rawIngredients = Array.isArray(parsed.ingredients) ? parsed.ingredients.slice(0, 20) : [];
  if (rawIngredients.length === 0) {
    throw new Error("AI 未拆解出有效食材");
  }

  const verifiedItems = [];
  for (const raw of rawIngredients) {
    if (!raw || typeof raw !== "object" || !String(raw.name || "").trim()) continue;
    const state = FOOD_STATES.includes(raw.state) ? raw.state : "ready_to_eat";
    const weightBasis = WEIGHT_BASES.includes(raw.weightBasis) ? raw.weightBasis : "edible";
    const porosityClass = POROSITY_CLASSES.includes(raw.porosityClass) ? raw.porosityClass : undefined;
    const lookup = repository
      ? await repository.findBestFoodMatch(userID, { name: raw.name, state })
      : { matchedFood: null, rawFoodFallback: null, yieldFactor: null };

    const item = verifyMealItem({
      rawItem: {
        name: raw.name,
        state,
        weightBasis,
        grams: Number(raw.grams) || 100,
        porosityClass,
        aiKcal: Number(raw.kcal) || 0,
        aiProteinG: Number(raw.proteinG ?? raw.protein) || 0,
        aiCarbsG: Number(raw.carbsG ?? raw.carbs) || 0,
        aiFatG: Number(raw.fatG ?? raw.fat) || 0,
      },
      matchedFood: lookup.matchedFood,
      rawFoodFallback: lookup.rawFoodFallback,
      yieldFactor: lookup.yieldFactor,
      oilTier: normalizedOil.oilTier,
      rinsed: normalizedOil.rinsed,
    });
    verifiedItems.push(item);
  }

  if (verifiedItems.length === 0) {
    throw new Error("AI 返回的食材格式无效");
  }

  const totals = sumMealItems(verifiedItems);
  const needsConfirmation = verifiedItems.some((item) => item.needsConfirmation);
  const warnings = verifiedItems
    .filter((item) => item.needsConfirmation)
    .flatMap((item) => item.verificationNotes.map((n) => `${item.name}：${n}`));

  const confidence = ["low", "medium", "high"].includes(parsed.confidence)
    ? (needsConfirmation && parsed.confidence === "high" ? "medium" : parsed.confidence)
    : "medium";

  return {
    title: String(parsed.title || "").trim().slice(0, 100) || verifiedItems.map((i) => i.name).join(" + ").slice(0, 100),
    mealSlot: safeSlot,
    oilTier: normalizedOil.oilTier,
    rinsed: normalizedOil.rinsed,
    confidence,
    needsConfirmation,
    summary: String(parsed.summary || "").trim().slice(0, 140) || "已完成食材拆解与权威库核验，确认后记入今日餐次。",
    totals: {
      grams: totals.totalGrams,
      kcal: totals.kcal,
      proteinG: totals.proteinG,
      carbsG: totals.carbsG,
      fatG: totals.fatG,
      absorbedOilG: totals.absorbedOilG,
    },
    items: verifiedItems,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 2. OCR Packaged Nutrition Label -> GB 28050 kJ/kcal & Atwater Check
// ---------------------------------------------------------------------------

export async function ocrLabelWithAI({
  imageBuffer = null,
  imageMime = "image/jpeg",
  rawText = "",
  barcode = null,
  productName = "",
  apiKey,
  model,
  baseURL,
  timeoutMs = DEFAULT_AI_TIMEOUT_MS,
  fetchImpl = fetch,
  signal,
}) {
  const prompt = `你是包装食品营养成分表 OCR 解析器。请严格提取标签上的原始数字与单位，不要自行换算 kJ 和 kcal。
只返回一个 JSON 对象（无 Markdown 代码块）：
{
  "name": "食品名称",
  "brand": "品牌（可空）",
  "basis": "per_100g" | "per_serving",
  "servingSizeG": 100,
  "energyValue": 1680,
  "energyUnit": "kJ" | "kcal",
  "proteinG": 10.5,
  "carbsG": 60.0,
  "fatG": 12.0,
  "fiberG": 3.0,
  "sodiumMg": 280
}
${productName ? `用户补充品名：${productName}\n` : ""}${rawText ? `标签补充文本：${rawText}\n` : ""}`;

  const imageDataURL = bufferToDataUrl(imageBuffer, imageMime);
  const content = imageDataURL
    ? [
        { type: "text", text: prompt },
        { type: "image_url", image_url: { url: imageDataURL } },
      ]
    : prompt;

  const text = await callChatCompletion({
    messages: [{ role: "user", content }],
    apiKey,
    model,
    baseURL,
    timeoutMs,
    maxTokens: 900,
    fetchImpl,
    signal,
  });

  const extracted = parseJsonObject(text);
  return verifyGb28050Label({
    ...extracted,
    name: extracted.name || productName || "未命名包装食品",
    barcode: barcode || extracted.barcode || null,
  });
}

// ---------------------------------------------------------------------------
// 3. Meal Decision Assistant ('fridge' | 'menu' | 'compare')
// ---------------------------------------------------------------------------

export async function decideMealWithAI({
  mode = "fridge",
  prompt: userPrompt = "",
  imageBuffer = null,
  imageMime = "image/jpeg",
  remainingBudget,
  userMemory = "",
  apiKey,
  model,
  baseURL,
  timeoutMs = DEFAULT_AI_TIMEOUT_MS,
  fetchImpl = fetch,
  signal,
}) {
  const safeMode = DECIDE_MODES.includes(mode) ? mode : "fridge";
  const modeGuide = {
    fridge: "冰箱凑一顿：根据现有食材与今日剩余热量/蛋白/碳水/脂肪预算，给出 2-3 个轻松可做的配餐组合。",
    menu: "拍菜单挑菜：根据菜单图片或菜名列表，优先推荐最贴合今日剩余预算且不油腻的 2-3 个点单方案。",
    compare: "货架对比：横向对比候选商品的蛋白密度、热量与脂肪负担，明确指出最推荐的一款及原因。",
  }[safeMode];

  const prompt = `你是食衡内置饮食助手（语气自然温和，不教训用户）。
场景：${modeGuide}
今日剩余预算：热量 ${Math.round(remainingBudget.kcal)} kcal，蛋白质 ${Math.round(remainingBudget.proteinG)}g，碳水 ${Math.round(remainingBudget.carbsG)}g，脂肪 ${Math.round(remainingBudget.fatG)}g。
${userMemory ? `用户个人饮食记忆：${userMemory.slice(0, 300)}\n` : ""}
用户补充：${userPrompt || "请结合图片和剩余预算直接给建议。"}

只返回一个 JSON 对象（无 Markdown 代码块）：
{
  "reply": "严格 1-2 行简洁人话结论（总字数 <= 90 字）",
  "recommendations": [
    {
      "id": "rec-1",
      "title": "推荐方案标题",
      "subtitle": "一句话卖点",
      "kcal": 520,
      "proteinG": 45,
      "carbsG": 50,
      "fatG": 12,
      "tags": ["高蛋白", "少油"],
      "items": ["鸡胸肉 150g", "熟米饭 150g"],
      "reason": "与今日剩余预算契合的原因"
    }
  ]
}`;

  const imageDataURL = bufferToDataUrl(imageBuffer, imageMime);
  const content = imageDataURL
    ? [
        { type: "text", text: prompt },
        { type: "image_url", image_url: { url: imageDataURL } },
      ]
    : prompt;

  const text = await callChatCompletion({
    messages: [{ role: "user", content }],
    apiKey,
    model,
    baseURL,
    timeoutMs,
    maxTokens: 1400,
    fetchImpl,
    signal,
  });

  const parsed = parseJsonObject(text);
  const rawRecs = Array.isArray(parsed.recommendations) ? parsed.recommendations.slice(0, 4) : [];
  const recommendations = rawRecs.map((rec, index) => ({
    id: String(rec?.id || `rec-${index + 1}`),
    title: String(rec?.title || `推荐方案 ${index + 1}`).trim().slice(0, 80),
    subtitle: String(rec?.subtitle || "").trim().slice(0, 120),
    kcal: round1(Number(rec?.kcal) || 0),
    proteinG: round1(Number(rec?.proteinG ?? rec?.protein) || 0),
    carbsG: round1(Number(rec?.carbsG ?? rec?.carbs) || 0),
    fatG: round1(Number(rec?.fatG ?? rec?.fat) || 0),
    tags: Array.isArray(rec?.tags) ? rec.tags.map((t) => String(t).slice(0, 20)).slice(0, 4) : [],
    items: Array.isArray(rec?.items) ? rec.items.map((i) => String(i).slice(0, 60)).slice(0, 8) : [],
    reason: String(rec?.reason || "").trim().slice(0, 160),
  }));

  return {
    mode: safeMode,
    reply: capTwoLines(parsed.reply),
    remainingBudget,
    recommendations,
  };
}

// ---------------------------------------------------------------------------
// 4. Conversational Assistant Chat with SSE Streaming (Zero Direct DB Writes!)
// ---------------------------------------------------------------------------

function extractAssistantCard(fullText) {
  const match = fullText.match(/<CARD_JSON>([\s\S]*?)<\/CARD_JSON>/i);
  if (!match) return { cleanText: fullText.trim(), card: null };
  const cleanText = fullText.replace(match[0], "").trim();
  try {
    const parsed = JSON.parse(match[1].trim());
    if (
      parsed &&
      typeof parsed === "object" &&
      ["meal_edit_preview", "weight_insight", "memory_suggestion"].includes(parsed.type) &&
      parsed.payload &&
      typeof parsed.payload === "object"
    ) {
      return { cleanText, card: { type: parsed.type, payload: parsed.payload } };
    }
  } catch {
    // Ignore malformed card JSON block
  }
  return { cleanText, card: null };
}

export async function runAssistantChat({
  message,
  todayContext,
  trendContext,
  userMemory = "",
  targetMeal = null,
  recentHistory = [],
  apiKey,
  model,
  baseURL,
  timeoutMs = DEFAULT_AI_TIMEOUT_MS,
  fetchImpl = fetch,
  signal,
  onDelta = null,
}) {
  const systemPrompt = `你是食衡内置饮食与营养助手。语气简洁、克制、有数据依据，绝不替用户直接修改记录，任何改账或记忆更新都只能输出预览卡片供用户点击确认。
【当前上下文】
- 今日日期：${todayContext.date}（${todayContext.dayType === "training" ? "力训日" : "休息日"}）
- 今日预算与剩余：目标 ${todayContext.targets.kcal} kcal，已吃 ${todayContext.consumed.kcal} kcal，剩余 ${todayContext.remaining.kcal} kcal / 蛋白 ${todayContext.remaining.proteinG}g / 碳水 ${todayContext.remaining.carbsG}g / 脂肪 ${todayContext.remaining.fatG}g
- 体重趋势：最新称重 ${trendContext.latestWeightKg ?? "暂无"} kg，20日EMA ${trendContext.latestEmaKg ?? "暂无"} kg${trendContext.fluctuation ? `（${trendContext.fluctuation.label}：${trendContext.fluctuation.explanation}）` : ""}
- 当前个人饮食记忆卡：${userMemory || "（空）"}
${targetMeal ? `- 当前选中餐食（ID: ${targetMeal.id}）：${targetMeal.title}（${targetMeal.kcal} kcal，蛋白 ${targetMeal.proteinG}g，油度 ${targetMeal.oilTier}，过水 ${targetMeal.rinsed ? "是" : "否"}）` : ""}

回复规则：
1. 先输出 1-3 行简洁自然的人话回复。
2. 如用户要求口语改账、询问体重波动原因或希望更新个人饮食记忆卡，请在回复末尾附加且仅附加一个 <CARD_JSON>{"type":"meal_edit_preview"|"weight_insight"|"memory_suggestion","payload":{...}}</CARD_JSON> 标签：
   - meal_edit_preview payload: { "mealId", "title", "oilTier", "rinsed", "note", "items": [...] }
   - weight_insight payload: { "latestWeightKg", "latestEmaKg", "deltaKg", "likelyWaterRetention", "takeaway" }
   - memory_suggestion payload: { "proposedSummaryText", "reason" }`;

  const messages = [
    { role: "system", content: systemPrompt },
    ...recentHistory.slice(-6).map((h) => ({ role: h.role, content: h.content })),
    { role: "user", content: message },
  ];

  const completionsURL = `${baseURL.replace(/\/+$/, "")}/chat/completions`;
  const upstream = await fetchImpl(completionsURL, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model,
      messages,
      stream: true,
      max_tokens: 1400,
      reasoning_effort: "none",
      thinking: { type: "disabled" },
    }),
    signal: composeSignal(signal, timeoutMs),
  });

  if (!upstream.ok) {
    const errText = await upstream.text().catch(() => "");
    let errBody = null;
    try {
      errBody = JSON.parse(errText);
    } catch {
      errBody = null;
    }
    throw new Error(errBody?.error?.message || `AI 服务暂时不可用（${upstream.status}）`);
  }

  const contentType = String(upstream.headers.get("content-type") || "").toLowerCase();
  let fullText = "";

  if (contentType.includes("text/event-stream") && upstream.body) {
    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let suppressedCardStream = false;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const chunk = JSON.parse(payload);
          const delta = chunk?.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta.length > 0) {
            fullText += delta;
            if (!suppressedCardStream) {
              const cardMarkerIdx = fullText.indexOf("<CARD_JSON>");
              if (cardMarkerIdx >= 0) {
                suppressedCardStream = true;
              } else if (onDelta) {
                await onDelta(delta);
              }
            }
          }
        } catch {
          // Ignore non-JSON SSE keepalive lines
        }
      }
    }
  } else {
    const raw = await upstream.text();
    let body = null;
    try {
      body = JSON.parse(raw);
    } catch {
      body = null;
    }
    fullText = extractTextFromCompletion(body);
    if (!fullText) throw new Error("AI 未返回可用结果");
    const { cleanText } = extractAssistantCard(fullText);
    if (onDelta && cleanText) {
      await onDelta(cleanText);
    }
  }

  const { cleanText, card } = extractAssistantCard(fullText);
  return {
    reply: cleanText || "已收到，请问需要我帮你预览调整哪一项？",
    card,
  };
}
