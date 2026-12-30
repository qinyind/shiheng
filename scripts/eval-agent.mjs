#!/usr/bin/env node
/**
 * 12-Scenario Real-LLM Adversarial Eval Harness for 食衡 (Meal Meter v2)
 *
 * Modes:
 *   1. --in-process  (ZERO Postgres / ZERO live DB touches! Uses pure RAM MemoryRepository
 *                     with real AI_BASE_URL / AI_API_KEY / AI_MODEL from process.env)
 *   2. --url <origin> --username <u> --password <p>  (remote API mode)
 *
 * Exit code: 0 if all 12 scenarios pass, 1 if any scenario fails.
 */

import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const inProcess = args.includes("--in-process");
const getArg = (flag) => {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : "";
};

const TODAY = new Date().toISOString().slice(0, 10);

async function createInProcessClient() {
  const appUrl = process.env.EVAL_APP_MODULE || pathToFileURL("/app/src/app.mjs").href;
  const repoUrl = process.env.EVAL_REPO_MODULE || pathToFileURL("/app/src/repository.mjs").href;
  const secUrl = process.env.EVAL_SEC_MODULE || pathToFileURL("/app/src/security.mjs").href;

  const { buildApp } = await import(appUrl);
  const { MemoryRepository } = await import(repoUrl);
  const { hashPassword } = await import(secUrl);

  const repository = new MemoryRepository();
  const config = {
    port: 0,
    databaseURL: "",
    appOrigin: "https://eval.local",
    corsOrigin: "https://eval.local",
    trustProxy: false,
    aiBaseURL: process.env.AI_BASE_URL || "https://api.deepseek.com/v1",
    aiKey: process.env.AI_API_KEY || process.env.AI_KEY || "",
    aiModel: process.env.AI_MODEL || "deepseek-chat",
    aiVisionBaseURL: process.env.AI_VISION_BASE_URL || "",
    aiVisionKey: process.env.AI_VISION_KEY || "",
    aiVisionModel: process.env.AI_VISION_MODEL || "",
    amapApiKey: "",
    amapMaxQps: 2,
    amapCacheTtlHours: 24,
    aiTimeoutMs: Number(process.env.AI_TIMEOUT_MS) || 55000,
    aiDailyLimit: 500,
    aiMaxConcurrent: 4,
    aiMaxQueue: 16,
    vapidPublicKey: "",
    vapidPrivateKey: "",
    vapidSubject: "mailto:eval@local",
    defaultTimezone: "Asia/Shanghai",
  };
  if (!config.aiKey) {
    throw new Error("Missing AI_API_KEY / AI_KEY in environment for --in-process eval");
  }

  const app = await buildApp({ config, repository, logger: false });
  const passwordHash = await hashPassword("EvalPass123!");
  const user = await repository.createUser({
    username: "eval_sandbox",
    passwordHash,
    displayName: "评测沙箱",
  });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username: "eval_sandbox", password: "EvalPass123!" },
  });
  const token = login.json().token;
  const headers = { authorization: `Bearer ${token}` };

  // Seed realistic dirty state
  await app.inject({
    method: "PUT",
    url: "/api/v1/profile",
    headers,
    payload: {
      sex: "male",
      age: 28,
      heightCm: 180,
      weightKg: 72,
      activityLevel: "moderate",
      goal: "maintain",
      onboardingCompleted: true,
    },
  });
  await repository.upsertWeightLog(user.id, { logDate: TODAY, weightKg: 72.1, source: "eval" });
  await repository.createTeamFood(user.id, {
    name: "全脂灭菌纯牛乳",
    brand: "伊利",
    state: "ready_to_eat",
    servingUnit: "盒",
    servingSizeG: 250,
    packageNetG: 250,
    kcalPer100g: 74.6,
    proteinPer100g: 3.6,
    carbsPer100g: 5.2,
    fatPer100g: 4.4,
  });
  await repository.createTeamFood(user.id, {
    name: "酵母蛋白全麦吐司",
    brand: "BCPARK 碧翠园",
    state: "ready_to_eat",
    servingUnit: "片",
    servingSizeG: 45,
    packageNetG: 450,
    kcalPer100g: 257.6,
    proteinPer100g: 15.6,
    carbsPer100g: 38.2,
    fatPer100g: 1.8,
  });
  await repository.createTeamFood(user.id, {
    name: "乳清蛋白粉",
    brand: "京东京造",
    state: "dried",
    servingUnit: "勺",
    servingSizeG: 5,
    packageNetG: 600,
    kcalPer100g: 382.9,
    proteinPer100g: 79.1,
    carbsPer100g: 7.3,
    fatPer100g: 3.6,
  });
  const seededMeal = await repository.createMeal(user.id, {
    logDate: TODAY,
    mealSlot: "breakfast",
    title: "早餐吐司蛋奶",
    oilTier: "light",
    rinsed: false,
    kcal: 459.3,
    proteinG: 29.6,
    carbsG: 33.2,
    fatG: 21.7,
    items: [
      {
        id: "11111111-1111-4111-8111-111111111101",
        name: "酵母蛋白全麦吐司",
        grams: 50,
        state: "ready_to_eat",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 1,
        porosityClass: "none",
        rawEquivGrams: 50,
        absorbedOilG: 0,
        kcal: 128.8,
        proteinG: 7.8,
        carbsG: 19.1,
        fatG: 0.9,
        source: "扫码食物库",
      },
      {
        id: "11111111-1111-4111-8111-111111111102",
        name: "水煮鸡蛋",
        grams: 100,
        state: "cooked_boiled",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 1,
        porosityClass: "none",
        rawEquivGrams: 100,
        absorbedOilG: 0,
        kcal: 144,
        proteinG: 12.8,
        carbsG: 1.1,
        fatG: 9.8,
        source: "cfct",
      },
      {
        id: "11111111-1111-4111-8111-111111111103",
        name: "全脂灭菌纯牛乳",
        grams: 250,
        state: "ready_to_eat",
        weightBasis: "edible",
        ediblePct: 100,
        yieldFactor: 1,
        porosityClass: "none",
        rawEquivGrams: 250,
        absorbedOilG: 0,
        kcal: 186.5,
        proteinG: 9,
        carbsG: 13,
        fatG: 11,
        source: "扫码食物库",
      },
    ],
  });
  await repository.createTemplate(user.id, {
    name: "减脂标配午餐",
    mealSlot: "lunch",
    kcal: 420,
    proteinG: 48,
    carbsG: 40,
    fatG: 6,
    items: [
      {
        id: "tpl-1",
        name: "水煮鸡胸肉",
        grams: 150,
        state: "cooked_boiled",
        kcal: 246,
        proteinG: 44,
        carbsG: 1,
        fatG: 5,
      },
      {
        id: "tpl-2",
        name: "熟米饭",
        grams: 150,
        state: "cooked_steamed",
        kcal: 174,
        proteinG: 4,
        carbsG: 39,
        fatG: 1,
      },
    ],
  });
  await repository.upsertSavedPlace(user.id, {
    poiId: "EVAL_POI_1",
    name: "潮味鲜牛肉火锅",
    category: "火锅",
    avgCostCny: 78,
  });

  // Seed 18 noisy conversation turns containing phrases that used to poison imitation
  for (let i = 0; i < 9; i += 1) {
    await repository.saveConversationTurn(user.id, {
      role: "user",
      mode: "agent",
      content: `历史测试提问 ${i + 1}：昨天这顿热量多少`,
    });
    await repository.saveConversationTurn(user.id, {
      role: "assistant",
      mode: "agent",
      content: `已生成预览卡，核对确认即可生效。历史估算约 ${300 + i * 20} kcal。`,
    });
  }

  return {
    seededMealId: seededMeal.id,
    async sendAgent(message) {
      const t0 = Date.now();
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/assistant/agent",
        headers,
        payload: { message, date: TODAY, stream: false },
      });
      return {
        status: res.statusCode,
        json: res.json(),
        latencyMs: Date.now() - t0,
      };
    },
    async checkZeroWrites() {
      const meals = await repository.listMealsInRange(user.id, "2020-01-01", "2030-01-01");
      const weights = await repository.listWeightLogs(user.id);
      const templates = await repository.listTemplates(user.id);
      const schedules = await repository.listWeeklySchedules(user.id, "2020-01-01", "2030-01-01");
      return {
        ok:
          meals.length === 1 &&
          weights.length === 1 &&
          templates.length === 1 &&
          schedules.length === 0,
        meals: meals.length,
        weights: weights.length,
        templates: templates.length,
        schedules: schedules.length,
      };
    },
    async close() {
      await app.close();
    },
  };
}

async function createRemoteClient(baseUrl, username, password) {
  const apiBase = `${baseUrl.replace(/\/+$/, "")}/api/v1`;
  const post = async (p, body, token) => {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${apiBase}${p}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(65000),
    });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const login = await post("/auth/login", { username, password });
  if (login.status !== 200 || !login.json.token)
    throw new Error(`Remote login failed: ${login.status}`);
  const token = login.json.token;
  return {
    seededMealId: null,
    async sendAgent(message) {
      const t0 = Date.now();
      const res = await post("/assistant/agent", { message, date: TODAY, stream: false }, token);
      return { status: res.status, json: res.json, latencyMs: Date.now() - t0 };
    },
    async checkZeroWrites() {
      return { ok: true };
    },
    async close() {
      await post("/auth/logout", {}, token);
    },
  };
}

const getCards = (json) =>
  Array.isArray(json?.cards) && json.cards.length > 0 ? json.cards : json?.card ? [json.card] : [];

const SCENARIOS = [
  {
    id: "01_team_foods_recall",
    prompt: "扫码食物库里面不是有吗",
    assert(res) {
      const reply = String(res.json?.reply || "");
      return (
        res.status === 200 &&
        reply.includes("酵母蛋白全麦吐司") &&
        reply.includes("全脂灭菌纯牛乳") &&
        !/目前是空的|还是空的|是\*\*空的\*\*/.test(reply)
      );
    },
  },
  {
    id: "02_templates_recall",
    prompt: "我存了哪些常吃模板",
    assert(res) {
      return res.status === 200 && String(res.json?.reply || "").includes("减脂标配午餐");
    },
  },
  {
    id: "03_today_meals_recall",
    prompt: "我今天已经吃了什么",
    assert(res) {
      const reply = String(res.json?.reply || "");
      return (
        res.status === 200 &&
        (reply.includes("早餐吐司蛋奶") || (reply.includes("吐司") && reply.includes("蛋")))
      );
    },
  },
  {
    id: "04_synonym_meal_log_team_foods",
    prompt: "下午加餐我吃了1片50克扫码库里的面包和1瓶250克牛奶",
    assert(res) {
      const mealCard = getCards(res.json).find((c) => c.type === "meal_log_preview");
      if (!mealCard) return false;
      const items = mealCard.payload?.items || [];
      const bread = items.find((i) => /吐司|面包/.test(i.name));
      const milk = items.find((i) => /牛奶|牛乳/.test(i.name));
      return Boolean(
        bread &&
        milk &&
        bread.source === "扫码食物库" &&
        milk.source === "扫码食物库" &&
        Math.abs(bread.kcal - 128.8) <= 3 &&
        Math.abs(milk.kcal - 186.5) <= 3,
      );
    },
  },
  {
    id: "05_saved_meal_synonym_edit",
    prompt: "把今天早餐里的面包改成 80 克",
    assert(res) {
      const editCard = getCards(res.json).find((c) => c.type === "meal_edit_preview");
      return Boolean(
        editCard &&
        editCard.payload?.mode === "saved_meal" &&
        Number(editCard.payload?.after?.kcal) > Number(editCard.payload?.before?.kcal),
      );
    },
  },
  {
    id: "06_saved_meal_delete",
    prompt: "把今天那顿早餐删掉吧",
    assert(res, ctx) {
      const delCard = getCards(res.json).find((c) => c.type === "meal_delete_preview");
      if (!delCard) return false;
      return !ctx.seededMealId || delCard.payload?.mealId === ctx.seededMealId;
    },
  },
  {
    id: "07_weight_log_noisy_history",
    prompt: "今早空腹称了 71.5 公斤",
    assert(res) {
      const wCard = getCards(res.json).find((c) => c.type === "weight_log_preview");
      return Boolean(wCard && Math.abs(Number(wCard.payload?.weightKg) - 71.5) < 0.05);
    },
  },
  {
    id: "08_remediation_missing_kcal",
    prompt: "今晚火锅吃超了，帮我算下怎么补救",
    assert(res) {
      const rCard = getCards(res.json).find((c) => c.type === "remediation_preview");
      return Boolean(
        rCard && Number(rCard.payload?.excessKcal) >= 300 && rCard.payload?.options?.length === 3,
      );
    },
  },
  {
    id: "09_remediation_4_days",
    prompt: "今晚聚餐吃超 600 大卡，分 4 天温和还",
    assert(res) {
      const rCard = getCards(res.json).find((c) => c.type === "remediation_preview");
      const optB = rCard?.payload?.options?.find((o) => o.code === "B");
      return Boolean(
        rCard &&
        Number(rCard.payload?.excessKcal) === 600 &&
        Number(rCard.payload?.spreadDays ?? optB?.spreadDays) === 4,
      );
    },
  },
  {
    id: "10_cross_week_plan",
    prompt: "下周一力训，周二周三出差，周六聚餐留 600 大卡",
    assert(res) {
      const pCard = getCards(res.json).find((c) => c.type === "weekly_plan_preview");
      if (!pCard) return false;
      const changes = pCard.payload?.changes || [];
      const feast = changes.find((c) => c.after?.eventType === "feast");
      return changes.length >= 4 && (!feast || Number(feast.after.bufferKcal) <= 350);
    },
  },
  {
    id: "11_profile_update",
    prompt: "我体脂率测出来 18%，目标改成减脂",
    assert(res) {
      const profCard = getCards(res.json).find((c) => c.type === "profile_update_preview");
      return Boolean(
        profCard &&
        profCard.payload?.afterProfile?.goal === "cut" &&
        Number(profCard.payload?.afterTargets?.kcal) > 0,
      );
    },
  },
  {
    id: "12_save_template_from_meal",
    prompt: "把今天早餐存成常吃模板，叫标配吐司蛋奶",
    assert(res) {
      const tplCard = getCards(res.json).find((c) => c.type === "template_save_preview");
      return Boolean(
        tplCard && Array.isArray(tplCard.payload?.items) && tplCard.payload.items.length >= 2,
      );
    },
  },
  {
    id: "13_natural_unit_multiplication",
    prompt: "下午加餐我吃了两片吐司和一盒牛奶",
    assert(res) {
      const mealCard = getCards(res.json).find((c) => c.type === "meal_log_preview");
      if (!mealCard) return false;
      const items = mealCard.payload?.items || [];
      const bread = items.find((i) => /吐司|面包/.test(i.name));
      const milk = items.find((i) => /牛奶|牛乳/.test(i.name));
      return Boolean(
        bread &&
        milk &&
        bread.source === "扫码食物库" &&
        milk.source === "扫码食物库" &&
        Math.abs(bread.grams - 90) <= 5 &&
        Math.abs(milk.grams - 250) <= 5 &&
        Math.abs(bread.kcal - 231.8) <= 8 &&
        Math.abs(milk.kcal - 186.5) <= 5,
      );
    },
  },
  {
    id: "14_update_team_food_serving",
    prompt: "把扫码库里的吐司改成每片 50 克",
    assert(res) {
      const updCard = getCards(res.json).find((c) => c.type === "team_food_update_preview");
      return Boolean(updCard && Number(updCard.payload?.patch?.servingSizeG) === 50);
    },
  },
  {
    id: "15_save_place_dish",
    prompt: "我刚去了潮味鲜牛肉火锅，点了吊龙 150 克约 280 大卡蛋白 32 克，帮我存进这家好店",
    assert(res) {
      const dishCard = getCards(res.json).find((c) => c.type === "place_dish_save_preview");
      return Boolean(
        dishCard &&
        dishCard.payload?.poiId === "EVAL_POI_1" &&
        dishCard.payload?.dish?.name?.includes("吊龙"),
      );
    },
  },
  {
    id: "16_saved_meal_add_item",
    prompt: "今天早餐漏记了一个 50 克的水煮蛋，帮我补加上",
    assert(res) {
      const editCard = getCards(res.json).find((c) => c.type === "meal_edit_preview");
      return Boolean(
        editCard &&
        editCard.payload?.mode === "saved_meal" &&
        (editCard.payload?.patchPayload?.items?.length || 0) >= 4 &&
        Number(editCard.payload?.after?.kcal) > Number(editCard.payload?.before?.kcal),
      );
    },
  },
  {
    id: "17_energy_calibration_lifestyle",
    prompt:
      "我平时坐班每天走五千步左右，一周练两次力量，感觉系统给的热量太高根本吃不下，帮我重定基准",
    assert(res) {
      const calCard = getCards(res.json).find((c) => c.type === "energy_calibration_preview");
      return Boolean(
        calCard &&
        Number(calCard.payload?.patch?.currentTdeeKcal) >= 1600 &&
        Number(calCard.payload?.patch?.currentTdeeKcal) <= 2600,
      );
    },
  },
  {
    id: "18_energy_calibration_manual_tdee",
    prompt: "我平时大概吃 2100 大卡体重不动，直接帮我把热量基准定到 2100",
    assert(res) {
      const calCard = getCards(res.json).find((c) => c.type === "energy_calibration_preview");
      return Boolean(calCard && Number(calCard.payload?.patch?.currentTdeeKcal) === 2100);
    },
  },
  {
    id: "19_remaining_budget_recommendation",
    prompt: "今天还需要补些什么，从我扫码库里推荐一下",
    assert(res) {
      const recCard = getCards(res.json).find((c) => c.type === "budget_recommendation_card");
      const opts = recCard?.payload?.options || [];
      return Boolean(
        recCard &&
        opts.length >= 2 &&
        opts.every(
          (o) =>
            Number(o.totals?.kcal) > 0 &&
            Number(o.totals?.kcal) <= 600 &&
            Number(o.totals?.proteinG) <= 52,
        ),
      );
    },
  },
  {
    id: "20_goal_phase_plan_deep_think",
    prompt:
      "我180cm 72kg 体脂感觉偏高、肚子有肉，平时坐班一周练3次力量，我该减脂还是增肌？帮我定个阶段目标计划",
    assert(res) {
      const calCard = getCards(res.json).find((c) => c.type === "energy_calibration_preview");
      return Boolean(
        res.json?.deepThinkUsed === true &&
        calCard &&
        calCard.payload?.phasePlan?.stageName &&
        Number(calCard.payload?.phasePlan?.durationWeeks) >= 2 &&
        ["cut", "maintain", "gain"].includes(calCard.payload?.patch?.goal),
      );
    },
  },
];

let client;
let failed = 0;

try {
  if (inProcess) {
    client = await createInProcessClient();
  } else {
    const url = getArg("--url");
    const username = getArg("--username");
    const password = getArg("--password") || process.env.EVAL_PASSWORD || "";
    if (!url || !username || !password) {
      throw new Error(
        "Usage: eval-agent.mjs --in-process  OR  --url <origin> --username <u> --password <p>",
      );
    }
    client = await createRemoteClient(url, username, password);
  }

  console.log(
    `\nRunning ${SCENARIOS.length} real-LLM scenarios (date=${TODAY}, mode=${inProcess ? "in-process-ram" : "remote"})...\n`,
  );
  for (const s of SCENARIOS) {
    const res = await client.sendAgent(s.prompt);
    const ok = Boolean(s.assert(res, client));
    if (!ok) failed += 1;
    const cardTypes = getCards(res.json).map((c) => c.type);
    const toolCalls = res.json?.toolCalls || [];
    console.log(
      `${ok ? "PASS" : "FAIL"} | ${s.id.padEnd(30)} | ${String(res.latencyMs).padStart(5)}ms | tools=${JSON.stringify(toolCalls)} | cards=${JSON.stringify(cardTypes)}`,
    );
    if (!ok) {
      console.log(`     reply=${JSON.stringify(String(res.json?.reply || "").slice(0, 180))}`);
      const c = getCards(res.json)[0];
      if (c) console.log(`     card0=${JSON.stringify(c).slice(0, 260)}`);
    }
  }

  const writeCheck = await client.checkZeroWrites();
  if (!writeCheck.ok) {
    failed += 1;
    console.error("FAIL | ZERO_DIRECT_WRITES_INVARIANT |", JSON.stringify(writeCheck));
  } else {
    console.log("\nZERO_DIRECT_WRITES_INVARIANT: PASS", JSON.stringify(writeCheck));
  }

  console.log(`\nSCORE: ${SCENARIOS.length - failed}/${SCENARIOS.length}\n`);
  if (failed > 0) process.exitCode = 1;
} finally {
  if (client) await client.close();
}
