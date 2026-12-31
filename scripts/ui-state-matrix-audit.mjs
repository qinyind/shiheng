import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT_DIR = process.env.UI_MATRIX_OUT_DIR || path.join(REPO_ROOT, "tmp-ui-matrix");
const PORT = 4179;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const MIN_BOTTOM_CLEARANCE_PX = 24;

fs.mkdirSync(OUT_DIR, { recursive: true });

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not start at ${url}`);
}

const previewBin = path.join(REPO_ROOT, "node_modules/.bin/vite");
const server = spawn(
  previewBin,
  ["preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"],
  { cwd: path.join(REPO_ROOT, "apps/web"), stdio: ["ignore", "pipe", "pipe"] },
);

let browser;
const consoleErrors = [];
const pageErrors = [];
const failures = [];

function check(cond, msg) {
  if (!cond) failures.push(msg);
}

// State 5 uses real demo JPEGs from apps/web/public/demo/

try {
  await waitForServer(BASE_URL);
  browser = await chromium.launch({ headless: true });

  // Live-mock context for states 1 & 3 (empty live + markdown/draft bottom)
  const makeLiveContext = async (historyMessages) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 884 },
      deviceScaleFactor: 2,
    });
    const page = await ctx.newPage();
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`[live] ${msg.text()}`);
    });
    page.on("pageerror", (err) => pageErrors.push(`[live] ${err.message}`));
    await page.addInitScript(() => {
      localStorage.setItem("meal_meter_v2_token", "matrix-audit-token");
      localStorage.setItem("meal_meter_v2_mode", "live");
    });
    await page.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      const json = (data) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
      if (url.includes("/auth/me"))
        return json({ user: { id: "u1", username: "audit", displayName: "矩阵" } });
      if (url.includes("/profile")) {
        return json({
          profile: {
            displayName: "矩阵",
            sex: "male",
            age: 28,
            heightCm: 180,
            weightKg: 72,
            activityLevel: "moderate",
            goal: "maintain",
            goalRatePct: 0,
            bmrFormula: "mifflin_st_jeor",
            trainingDayCarbSplit: true,
            proteinGPerKg: 2.0,
            fatGPerKg: 0.7,
            onboardingCompleted: true,
          },
          safetyFloors: { minKcal: 1650, minProteinG: 120, minFatRegularG: 45 },
          webhookToken: "tok",
          webhookConnected: false,
        });
      }
      if (url.includes("/assistant/history")) return json({ messages: historyMessages });
      return json({
        date: "2026-12-27",
        dayType: "training",
        dayStatus: "normal",
        meals: [],
        consumed: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
        remaining: { kcal: 2400, proteinG: 145, carbsG: 280, fatG: 65 },
        targets: { kcal: 2400, proteinG: 145, carbsG: 280, fatG: 65 },
        progress: { kcalPct: 0, proteinPct: 0, carbsPct: 0, fatPct: 0 },
        weekBudget: { remainingKcal: 12000, weeklyTargetKcal: 16800, daysRemaining: 5 },
        suggestion: null,
        activeRemediation: null,
      });
    });
    return { ctx, page };
  };

  // State 1: Truly empty live assistant
  {
    const { ctx, page } = await makeLiveContext([]);
    await page.goto(`${BASE_URL}/#/assistant`, { waitUntil: "networkidle" });
    await page.getByText("一句话或几张图搞定全站").waitFor();
    const m = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      hasChips: ["记今早体重", "排下周计划", "吃超了怎么补救", "附近高蛋白外食"].every((t) =>
        document.body.innerText.includes(t),
      ),
    }));
    check(m.scrollW <= 390, `state 1 empty overflow: ${m.scrollW}`);
    check(m.hasChips, "state 1 empty missing quick capability chips");
    await page.screenshot({ path: path.join(OUT_DIR, "01-empty.png") });
    console.log("STATE_1_EMPTY:", JSON.stringify(m));
    await ctx.close();
  }

  // State 3: Markdown bold+bullet reply + meal draft card scrolled to bottom
  {
    const { ctx, page } = await makeLiveContext([
      {
        id: "h1",
        role: "user",
        mode: "agent",
        content: "我吃了1片50克扫码库里的吐司加两个水煮蛋再加一瓶250克牛奶",
        createdAt: "2026-12-27T06:00:00Z",
        cardPayload: null,
      },
      {
        id: "h2",
        role: "assistant",
        mode: "agent",
        content:
          "已按 **扫码食物库** 精准核算，这顿合计 **459 kcal**（蛋白 30g、碳水 33g、脂肪 22g）。\n\n### 接下来建议\n- **晚饭**：瘦牛肉 180g + 熟米饭 220g。\n- **睡前**：无糖酸奶 150g 补足蛋白。",
        createdAt: "2026-12-27T06:00:05Z",
        cardPayload: {
          type: "meal_log_preview",
          payload: {
            title: "吐司蛋奶",
            mealSlot: "breakfast",
            oilTier: "light",
            rinsed: false,
            summary: "已按扫码食物库核算",
            items: [
              {
                id: "i1",
                name: "酵母蛋白全麦吐司",
                grams: 50,
                state: "ready_to_eat",
                weightBasis: "edible",
                ediblePct: 100,
                kcal: 128.8,
                proteinG: 7.8,
                carbsG: 19.1,
                fatG: 0.9,
                source: "扫码食物库",
              },
              {
                id: "i2",
                name: "水煮鸡蛋",
                grams: 100,
                state: "cooked_boiled",
                weightBasis: "edible",
                ediblePct: 100,
                kcal: 144,
                proteinG: 12.8,
                carbsG: 1.1,
                fatG: 9.8,
                source: "cfct",
              },
              {
                id: "i3",
                name: "全脂灭菌纯牛乳",
                grams: 250,
                state: "ready_to_eat",
                weightBasis: "edible",
                ediblePct: 100,
                kcal: 186.5,
                proteinG: 9,
                carbsG: 13,
                fatG: 11,
                source: "扫码食物库",
              },
            ],
          },
        },
      },
    ]);
    await page.goto(`${BASE_URL}/#/assistant`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="draft-total-kcal"]');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const cancelBtn = [...document.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "取消",
      );
      const newChatBtn = document.querySelector('button[aria-label="开启新对话"]');
      const newChatRect = newChatBtn ? newChatBtn.getBoundingClientRect() : null;
      const form = document.querySelector("form");
      const cancelBottom = cancelBtn ? Math.round(cancelBtn.getBoundingClientRect().bottom) : 9999;
      const composerTop = form ? Math.round(form.getBoundingClientRect().top) : 0;
      return {
        scrollW: document.documentElement.scrollWidth,
        hasRawAsterisks: document.body.innerText.includes("**"),
        strongCount: document.querySelectorAll('[data-testid="assistant-messages"] strong').length,
        clearancePx: composerTop - cancelBottom,
        welcomeCardHidden: !document.body.innerText.includes("一句话或几张图搞定全站"),
        newChatPinnedTop: Boolean(newChatRect && newChatRect.top >= 0 && newChatRect.bottom <= 100),
      };
    });
    check(m.scrollW <= 390, `state 3 markdown_draft overflow: ${m.scrollW}`);
    check(!m.hasRawAsterisks, "state 3 raw ** asterisks leaked");
    check(m.strongCount >= 2, `state 3 expected >=2 <strong> nodes, got ${m.strongCount}`);
    check(
      m.clearancePx >= MIN_BOTTOM_CLEARANCE_PX,
      `state 3 bottom clearance too small: ${m.clearancePx}px`,
    );
    check(m.welcomeCardHidden, "state 3 welcome card leaked mid-chat");
    check(m.newChatPinnedTop, "state 3 开启新对话 button not pinned at top while scrolled");
    await page.screenshot({ path: path.join(OUT_DIR, "03-markdown-draft.png") });
    console.log("STATE_3_MARKDOWN_DRAFT:", JSON.stringify(m));
    await ctx.close();
  }

  // State 3c: Live heavy-oil recalculation on stir-fried lunch draft (legacy porosityClass: "none")
  {
    const { ctx, page } = await makeLiveContext([
      {
        id: "oil-turn",
        role: "assistant",
        mode: "agent",
        content: "已按炒制盒饭拆解食材，切换少油/常规/重油会实时重算热量与脂肪。",
        createdAt: "2026-12-28T04:15:00Z",
        cardPayload: {
          type: "meal_log_preview",
          payload: {
            title: "小炒牛肉盒饭",
            mealSlot: "lunch",
            oilTier: "light",
            rinsed: false,
            summary: "盒饭拆解完成",
            items: [
              {
                id: "o1",
                name: "牛肉（炒）",
                grams: 100,
                state: "cooked_stirfried",
                weightBasis: "edible",
                ediblePct: 100,
                porosityClass: "none",
                kcal: 200,
                proteinG: 20,
                carbsG: 2,
                fatG: 12,
                source: "ai_estimate",
              },
              {
                id: "o2",
                name: "菜苔",
                grams: 150,
                state: "cooked_stirfried",
                weightBasis: "edible",
                ediblePct: 100,
                porosityClass: "none",
                kcal: 36,
                proteinG: 2.7,
                carbsG: 5.4,
                fatG: 0.6,
                source: "ai_estimate",
              },
              {
                id: "o3",
                name: "米饭",
                grams: 250,
                state: "cooked_steamed",
                weightBasis: "edible",
                ediblePct: 100,
                porosityClass: "none",
                kcal: 290,
                proteinG: 6.5,
                carbsG: 64.8,
                fatG: 0.8,
                source: "cfct",
              },
            ],
          },
        },
      },
    ]);
    await page.goto(`${BASE_URL}/#/assistant`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="draft-total-kcal"]');
    const readTotals = () =>
      page.evaluate(() => ({
        kcal: Number(
          document
            .querySelector('[data-testid="draft-total-kcal"]')
            ?.textContent?.replace(/,/g, "") || 0,
        ),
        fat: Number(document.querySelector('[data-testid="draft-fat-grams"]')?.textContent || 0),
        note: document.querySelector('[data-testid="oil-note"]')?.textContent || "",
      }));
    const light = await readTotals();
    await page.getByRole("button", { name: "重油", exact: true }).click();
    await page.waitForTimeout(200);
    const heavy = await readTotals();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(200);
    check(
      heavy.kcal > light.kcal,
      `state 3c heavy kcal (${heavy.kcal}) must exceed light (${light.kcal})`,
    );
    check(
      heavy.fat > light.fat,
      `state 3c heavy fat (${heavy.fat}) must exceed light (${light.fat})`,
    );
    await page.screenshot({ path: path.join(OUT_DIR, "03c-heavy-oil-live.png") });
    console.log("STATE_3C_HEAVY_OIL_LIVE:", JSON.stringify({ light, heavy }));
    await ctx.close();
  }

  // State 3b: Scanned food label card with editable serving unit & gram spec
  {
    const { ctx, page } = await makeLiveContext([
      {
        id: "lbl-turn",
        role: "assistant",
        mode: "ocr_label",
        content: "已识别包装营养成分表，核对每片克重后即可收录。",
        createdAt: "2026-12-27T06:10:00Z",
        cardPayload: {
          type: "food_label_preview",
          payload: {
            name: "酵母蛋白全麦吐司",
            brand: "BCPARK 碧翠园",
            basis: "per_100g",
            servingSizeG: 100,
            originalUnit: "kJ",
            convertedFromKj: true,
            servingUnit: "片",
            servingUnitG: 45,
            netContentG: 450,
            per100g: { kcal: 257.6, proteinG: 15.6, carbsG: 38.2, fatG: 1.8 },
            atwaterCheck: {
              declaredKcal: 257.6,
              calculatedKcal: 231.4,
              deviationPct: 10.2,
              passed: true,
            },
            blocked: false,
            warnings: [],
          },
        },
      },
    ]);
    await page.goto(`${BASE_URL}/#/assistant`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="label-serving-spec"]');
    const m = await page.evaluate(() => {
      const card = document.querySelector('[data-testid="food-label-card"]');
      const form = document.querySelector("form");
      return {
        scrollW: document.documentElement.scrollWidth,
        hasSpecRow: Boolean(document.querySelector('[data-testid="label-serving-spec"]')),
        hasPerUnitKcal: document.body.innerText.includes("≈ 116 kcal"),
        clearancePx:
          card && form
            ? Math.round(form.getBoundingClientRect().top - card.getBoundingClientRect().bottom)
            : -1,
      };
    });
    check(m.scrollW <= 390, `state 3b food_label_spec overflow: ${m.scrollW}`);
    check(
      m.hasSpecRow && m.hasPerUnitKcal,
      "state 3b missing serving spec row or live per-unit kcal",
    );
    check(
      m.clearancePx >= MIN_BOTTOM_CLEARANCE_PX,
      `state 3b bottom clearance too small: ${m.clearancePx}px`,
    );
    await page.screenshot({ path: path.join(OUT_DIR, "03b-food-label-spec.png") });
    console.log("STATE_3B_FOOD_LABEL_SPEC:", JSON.stringify(m));
    await ctx.close();
  }

  // Demo context for states 2, 4, 5, 6
  const demoCtx = await browser.newContext({
    viewport: { width: 390, height: 884 },
    deviceScaleFactor: 2,
  });
  const demoPage = await demoCtx.newPage();
  demoPage.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`[demo] ${msg.text()}`);
  });
  demoPage.on("pageerror", (err) => pageErrors.push(`[demo] ${err.message}`));

  await demoPage.goto(BASE_URL, { waitUntil: "networkidle" });
  await demoPage.getByRole("button", { name: "演示数据快速预览" }).click();
  await demoPage.getByRole("heading", { name: "今天" }).waitFor();

  // State 6a: Today page
  const mToday = await demoPage.evaluate(() => ({ scrollW: document.documentElement.scrollWidth }));
  check(mToday.scrollW <= 390, `state 6 today overflow: ${mToday.scrollW}`);
  await demoPage.screenshot({ path: path.join(OUT_DIR, "06a-today.png") });

  // State 6b: Plan page
  await demoPage.getByRole("button", { name: "周计划" }).click();
  await demoPage.getByRole("heading", { name: "周计划" }).waitFor();
  const mPlan = await demoPage.evaluate(() => ({ scrollW: document.documentElement.scrollWidth }));
  check(mPlan.scrollW <= 390, `state 6 plan overflow: ${mPlan.scrollW}`);
  await demoPage.screenshot({ path: path.join(OUT_DIR, "06b-plan.png") });
  console.log("STATE_6_TODAY_PLAN:", JSON.stringify({ today: mToday, plan: mPlan }));

  // Enter Assistant -> clear -> State 4 multi-cards stacked
  await demoPage.goto(`${BASE_URL}/#/assistant`, { waitUntil: "networkidle" });
  await demoPage.getByRole("button", { name: "新对话" }).click();
  await demoPage.getByText("一句话或几张图搞定全站").waitFor();
  await demoPage.getByRole("button", { name: "记今早体重" }).click();
  await demoPage.getByTestId("weight-log-card").waitFor();
  await demoPage.getByPlaceholder(/记餐、记体重、改计划/).fill("今晚火锅吃超了 600 大卡怎么恢复");
  await demoPage.getByRole("button", { name: "发送" }).click();
  await demoPage.getByTestId("remediation-card").waitFor();
  await demoPage.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await demoPage.waitForTimeout(300);
  const m4 = await demoPage.evaluate(() => {
    const remBtn = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "采用此方案",
    );
    const form = document.querySelector("form");
    return {
      scrollW: document.documentElement.scrollWidth,
      bothVisible:
        Boolean(document.querySelector('[data-testid="weight-log-card"]')) &&
        Boolean(document.querySelector('[data-testid="remediation-card"]')),
      clearancePx:
        form && remBtn
          ? Math.round(form.getBoundingClientRect().top - remBtn.getBoundingClientRect().bottom)
          : -1,
    };
  });
  check(m4.scrollW <= 390, `state 4 multi_cards overflow: ${m4.scrollW}`);
  check(m4.bothVisible, "state 4 expected both weight & remediation cards visible");
  check(
    m4.clearancePx >= MIN_BOTTOM_CLEARANCE_PX,
    `state 4 bottom clearance too small: ${m4.clearancePx}px`,
  );
  await demoPage.screenshot({ path: path.join(OUT_DIR, "04-multi-cards.png") });
  console.log("STATE_4_MULTI_CARDS:", JSON.stringify(m4));

  // State 2: Active mid-chat with cards dismissed (welcome card MUST stay hidden!)
  await demoPage.getByRole("button", { name: "取消体重卡片" }).click();
  const remClose = demoPage.locator('[data-testid="remediation-card"] button').first();
  await remClose.click();
  await demoPage.waitForTimeout(250);
  const m2 = await demoPage.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    welcomeCardHidden: !document.body.innerText.includes("一句话或几张图搞定全站"),
    hasMessages: Boolean(document.querySelector('[data-testid="assistant-messages"]')),
  }));
  check(m2.scrollW <= 390, `state 2 mid_chat overflow: ${m2.scrollW}`);
  check(m2.welcomeCardHidden, "state 2 welcome card leaked in mid-chat no-card state");
  check(m2.hasMessages, "state 2 expected messages visible");
  await demoPage.screenshot({ path: path.join(OUT_DIR, "02-mid-chat.png") });
  console.log("STATE_2_MID_CHAT:", JSON.stringify(m2));

  // State 5: Pending multi-image tray (2 real JPEG images)
  const fileInput = demoPage.locator('input[type="file"]');
  await fileInput.setInputFiles([
    path.join(REPO_ROOT, "apps/web/public/demo/cafeteria_stirfry_rice.jpg"),
    path.join(REPO_ROOT, "apps/web/public/demo/fridge_ingredients.jpg"),
  ]);
  await demoPage.waitForSelector('[data-testid="pending-images-tray"]', { timeout: 10000 });
  await demoPage.waitForTimeout(250);
  const m5 = await demoPage.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    thumbCount: document.querySelectorAll('[data-testid="pending-images-tray"] img').length,
  }));
  check(m5.scrollW <= 390, `state 5 pending_images overflow: ${m5.scrollW}`);
  check(m5.thumbCount === 2, `state 5 expected 2 image thumbnails, got ${m5.thumbCount}`);
  await demoPage.screenshot({ path: path.join(OUT_DIR, "05-pending-images.png") });
  console.log("STATE_5_PENDING_IMAGES:", JSON.stringify(m5));

  // State 7: Scanned foods sheet list + manual serving spec edit form
  await demoPage.goto(`${BASE_URL}/#/`, { waitUntil: "networkidle" });
  await demoPage.getByRole("heading", { name: "今天" }).waitFor();
  await demoPage.getByRole("button", { name: "记一笔" }).click();
  await demoPage.getByText("扫码食物库").waitFor();
  await demoPage.getByText("扫码食物库").click();
  await demoPage.getByRole("heading", { name: "扫码食物库" }).waitFor();
  await demoPage.getByRole("button", { name: "编辑山姆会员店·去皮烤鸡腿肉" }).waitFor();
  await demoPage.waitForTimeout(250);
  const m7List = await demoPage.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    hasEditBtn: Boolean(document.querySelector('button[aria-label="编辑山姆会员店·去皮烤鸡腿肉"]')),
  }));
  check(m7List.scrollW <= 390, `state 7 list overflow: ${m7List.scrollW}`);
  check(m7List.hasEditBtn, "state 7 missing manual edit button");
  await demoPage.screenshot({ path: path.join(OUT_DIR, "07a-scanned-foods-list.png") });

  await demoPage.getByRole("button", { name: "编辑山姆会员店·去皮烤鸡腿肉" }).click();
  await demoPage.waitForSelector('[data-testid="scanned-food-serving-spec"]');
  await demoPage.waitForSelector('[data-testid="scanned-food-save-btn"]');
  await demoPage.waitForTimeout(250);
  const m7Edit = await demoPage.evaluate(() => {
    const saveBtn = document.querySelector('[data-testid="scanned-food-save-btn"]');
    return {
      scrollW: document.documentElement.scrollWidth,
      saveBtnBottom: saveBtn ? Math.round(saveBtn.getBoundingClientRect().bottom) : 9999,
    };
  });
  check(m7Edit.scrollW <= 390, `state 7 edit overflow: ${m7Edit.scrollW}`);
  check(
    m7Edit.saveBtnBottom <= 884,
    `state 7 save button clipped below viewport: ${m7Edit.saveBtnBottom}`,
  );
  await demoPage.screenshot({ path: path.join(OUT_DIR, "07b-scanned-foods-edit.png") });
  console.log("STATE_7_SCANNED_FOODS_EDIT:", JSON.stringify({ list: m7List, edit: m7Edit }));

  // State 8a: Profile edit drawer with mild recomposition + live preview
  await demoPage.getByRole("button", { name: "关闭扫码食物库" }).click();
  await demoPage.waitForTimeout(200);
  await demoPage.getByRole("button", { name: "个人主页" }).click();
  await demoPage.getByRole("heading", { name: "我的" }).waitFor();
  await demoPage.getByRole("button", { name: "编辑" }).click();
  await demoPage.waitForSelector('[data-testid="profile-live-target-preview"]');
  await demoPage.waitForTimeout(250);
  const m8Profile = await demoPage.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    hasPreview: Boolean(document.querySelector('[data-testid="profile-live-target-preview"]')),
  }));
  check(m8Profile.scrollW <= 390, `state 8 profile overflow: ${m8Profile.scrollW}`);
  check(m8Profile.hasPreview, "state 8 profile missing live target preview");
  await demoPage.screenshot({ path: path.join(OUT_DIR, "08b-profile-live-preview.png") });

  // State 8b: Assistant energy_calibration_preview card
  await demoPage.getByRole("button", { name: "让 AI 帮我重新定标" }).click();
  await demoPage.getByRole("heading", { name: "助手" }).waitFor();
  const staleRemoveBtns = demoPage.getByRole("button", { name: "移除待发送图片" });
  while ((await staleRemoveBtns.count()) > 0) {
    await staleRemoveBtns.first().click();
  }
  await demoPage.getByRole("button", { name: "发送", exact: true }).click();
  await demoPage.waitForSelector('[data-testid="energy-calibration-card"]');
  await demoPage.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await demoPage.waitForTimeout(300);
  const m8Card = await demoPage.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "确认启用新基准",
    );
    const form = document.querySelector("form");
    return {
      scrollW: document.documentElement.scrollWidth,
      clearancePx:
        btn && form
          ? Math.round(form.getBoundingClientRect().top - btn.getBoundingClientRect().bottom)
          : -1,
    };
  });
  check(m8Card.scrollW <= 390, `state 8 card overflow: ${m8Card.scrollW}`);
  check(
    m8Card.clearancePx >= MIN_BOTTOM_CLEARANCE_PX,
    `state 8 card bottom clearance too small: ${m8Card.clearancePx}px`,
  );
  await demoPage.screenshot({ path: path.join(OUT_DIR, "08a-energy-calibration-card.png") });
  console.log("STATE_8_ENERGY_CALIBRATION:", JSON.stringify({ profile: m8Profile, card: m8Card }));

  // State 9: Deterministic remaining-budget recommendation card (2 options + excluded note)
  await demoPage.getByRole("button", { name: "新对话" }).click();
  await demoPage.getByText("一句话或几张图搞定全站").waitFor();
  await demoPage
    .getByPlaceholder(/记餐、记体重、改计划/)
    .fill("今天还需要补些什么，从我扫码库里推荐一下");
  await demoPage.getByRole("button", { name: "发送", exact: true }).click();
  await demoPage.waitForSelector('[data-testid="budget-recommendation-card"]');
  await demoPage.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await demoPage.waitForTimeout(300);
  const m9 = await demoPage.evaluate(() => {
    const btns = [...document.querySelectorAll('[data-testid^="budget-option-btn-"]')];
    const lastBtn = btns[btns.length - 1];
    const form = document.querySelector("form");
    return {
      scrollW: document.documentElement.scrollWidth,
      optionBtnCount: btns.length,
      clearancePx:
        lastBtn && form
          ? Math.round(form.getBoundingClientRect().top - lastBtn.getBoundingClientRect().bottom)
          : -1,
    };
  });
  check(m9.scrollW <= 390, `state 9 budget card overflow: ${m9.scrollW}`);
  check(m9.optionBtnCount === 2, `state 9 expected 2 option buttons, got ${m9.optionBtnCount}`);
  check(
    m9.clearancePx >= MIN_BOTTOM_CLEARANCE_PX,
    `state 9 bottom clearance too small: ${m9.clearancePx}px`,
  );
  await demoPage.screenshot({ path: path.join(OUT_DIR, "09-budget-recommendation.png") });
  console.log("STATE_9_BUDGET_RECOMMENDATION:", JSON.stringify(m9));

  // State 10: On-demand deep-think toggle + AI goal phase plan card + Profile entry
  const toggleBtn = demoPage.getByTestId("deep-think-toggle");
  const initialPressed = await toggleBtn.getAttribute("aria-pressed");
  check(
    initialPressed === "false",
    `state 10 expected deep-think initially false, got ${initialPressed}`,
  );
  await toggleBtn.click();
  check(
    (await toggleBtn.getAttribute("aria-pressed")) === "true",
    "state 10 toggle failed to turn true",
  );
  await demoPage
    .getByPlaceholder(/深度思考|记餐、记体重、改计划/)
    .fill("我180cm 72kg 感觉肚子肉多，该减脂还是增肌？帮我定个阶段目标计划");
  await demoPage.getByRole("button", { name: "发送", exact: true }).click();
  await demoPage.waitForSelector('[data-testid="goal-phase-plan-box"]');
  await demoPage.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await demoPage.waitForTimeout(300);
  const m10Card = await demoPage.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "确认启用该阶段计划",
    );
    const form = document.querySelector("form");
    return {
      scrollW: document.documentElement.scrollWidth,
      hasPhaseBox: Boolean(document.querySelector('[data-testid="goal-phase-plan-box"]')),
      hasConfirmBtn: Boolean(btn),
      clearancePx:
        btn && form
          ? Math.round(form.getBoundingClientRect().top - btn.getBoundingClientRect().bottom)
          : -1,
    };
  });
  check(m10Card.scrollW <= 390, `state 10 card overflow: ${m10Card.scrollW}`);
  check(
    m10Card.hasPhaseBox && m10Card.hasConfirmBtn,
    "state 10 missing phase plan box or confirm button",
  );
  check(
    m10Card.clearancePx >= MIN_BOTTOM_CLEARANCE_PX,
    `state 10 bottom clearance too small: ${m10Card.clearancePx}px`,
  );
  await demoPage.screenshot({ path: path.join(OUT_DIR, "10-goal-plan-deep-think.png") });

  await demoPage.goto(`${BASE_URL}/#/profile`, { waitUntil: "networkidle" });
  await demoPage.waitForSelector('[data-testid="profile-ai-goal-plan-btn"]');
  await demoPage.waitForTimeout(250);
  const m10Profile = await demoPage.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    hasGoalBtn: Boolean(document.querySelector('[data-testid="profile-ai-goal-plan-btn"]')),
  }));
  check(m10Profile.scrollW <= 390, `state 10b profile overflow: ${m10Profile.scrollW}`);
  check(m10Profile.hasGoalBtn, "state 10b missing AI goal plan entry button");
  await demoPage.screenshot({ path: path.join(OUT_DIR, "10b-profile-goal-entry.png") });
  console.log(
    "STATE_10_DEEP_THINK_GOAL_PLAN:",
    JSON.stringify({ card: m10Card, profile: m10Profile }),
  );

  // State 11: Next-day morning adaptive handoff strip on TodayPage (render + one-tap gentle spread)
  await demoPage.goto(`${BASE_URL}/#/`, { waitUntil: "networkidle" });
  await demoPage.getByRole("heading", { name: "今天" }).waitFor();
  await demoPage.waitForSelector('[data-testid="morning-handoff-card"]');
  await demoPage.waitForTimeout(200);
  const m11Before = await demoPage.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    hasCard: Boolean(document.querySelector('[data-testid="morning-handoff-card"]')),
  }));
  check(m11Before.scrollW <= 390, `state 11a today handoff overflow: ${m11Before.scrollW}`);
  check(m11Before.hasCard, "state 11a missing morning handoff card");
  await demoPage.screenshot({ path: path.join(OUT_DIR, "11a-morning-handoff.png") });

  await demoPage.getByRole("button", { name: "分 3 天温和摊平" }).click();
  await demoPage.waitForSelector('[data-testid="morning-handoff-card"]', { state: "hidden" });
  await demoPage.waitForTimeout(250);
  const m11After = await demoPage.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    cardGone: !document.querySelector('[data-testid="morning-handoff-card"]'),
    hasRemediationPill: document.body.innerText.includes("温和微调"),
  }));
  check(m11After.scrollW <= 390, `state 11b today handoff applied overflow: ${m11After.scrollW}`);
  check(
    m11After.cardGone && m11After.hasRemediationPill,
    "state 11b expected card dismissed and active remediation pill shown",
  );
  await demoPage.screenshot({ path: path.join(OUT_DIR, "11b-morning-handoff-applied.png") });
  console.log("STATE_11_MORNING_HANDOFF:", JSON.stringify({ before: m11Before, after: m11After }));

  // Desktop shell checks (1280x800 & 1440x900)
  for (const [vw, vh] of [
    [1280, 800],
    [1440, 900],
  ]) {
    await demoPage.setViewportSize({ width: vw, height: vh });
    await demoPage.waitForTimeout(150);
    const desk = await demoPage.evaluate(
      (expectedW) => ({
        scrollW: document.documentElement.scrollWidth,
        fits: document.documentElement.scrollWidth <= expectedW,
      }),
      vw,
    );
    check(desk.fits, `desktop ${vw}x${vh} horizontal overflow: ${desk.scrollW}`);
    await demoPage.screenshot({ path: path.join(OUT_DIR, `11c-desktop-${vw}x${vh}.png`) });
  }

  await demoCtx.close();

  console.log("CONSOLE_ERRORS:", JSON.stringify(consoleErrors));
  console.log("PAGE_ERRORS:", JSON.stringify(pageErrors));
  console.log("FAILURES:", JSON.stringify(failures));

  if (consoleErrors.length > 0 || pageErrors.length > 0 || failures.length > 0) {
    process.exitCode = 1;
  }
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
}
