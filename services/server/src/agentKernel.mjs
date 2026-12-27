import { ToolLoopAgent, isStepCount, tool } from "ai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { z } from "zod";
import { DEFAULT_AI_TIMEOUT_MS } from "./config.mjs";
import {
  DAY_TYPES,
  FOOD_STATES,
  MEAL_SLOTS,
  POROSITY_CLASSES,
  WEIGHT_BASES,
  calculateDailyTargets,
  normalizeOilSelection,
  sumMealItems,
  verifyMealItem,
} from "./nutritionDomain.mjs";
import {
  EVENT_TYPES,
  computePreFeastBuffer,
  getIsoWeekday,
  getMondayOfWeek,
} from "./phase2Domain.mjs";
import { extractAssistantCard } from "./assistant.mjs";

const CN_WEEKDAYS = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];

const TOOL_STATUS_LABELS = Object.freeze({
  preview_meal_log: "正在核验食材与烹调油…",
  preview_weekly_plan: "正在按安全底线排定本周计划…",
  preview_meal_edit: "正在计算调整后的餐食营养…",
  query_user_context: "正在读取你的近期饮食与体重数据…",
  suggest_memory_update: "正在整理饮食记忆更新建议…",
});

function buildCardFallbackReply(card) {
  if (!card) return "已收到，你可以直接告诉我吃了什么、想怎么调整本周计划，或询问营养问题。";
  switch (card.type) {
    case "meal_log_preview":
      return `已为你拆解「${card.payload?.title || "本餐"}」（约 ${Math.round(Number(card.payload?.totals?.kcal) || 0)} kcal），核对油度与克重后点击确认即可记入。`;
    case "weekly_plan_preview":
      return card.payload?.summary || `已生成本周 ${card.payload?.changes?.length || 0} 项排班调整预览，核对确认后应用生效。`;
    case "meal_edit_preview":
      return "已按你的口语要求更新预览卡片，确认无误后保存即可。";
    case "memory_suggestion":
      return "已整理好饮食记忆更新建议，点击「记住」后就会长期生效。";
    default:
      return "已生成预览卡片，请确认后继续。";
  }
}

/**
 * Deterministic preview builder for weekly schedule diffs with IOC 2023 REDs safety floors.
 * Never mutates the database directly.
 */
export function buildWeeklyPlanDiffPreview({
  week,
  nextWeek = null,
  profile,
  summary,
  proposedDays,
}) {
  const existingByDate = new Map();
  for (const d of week?.days || []) existingByDate.set(d.planDate, d);
  for (const d of nextWeek?.days || []) existingByDate.set(d.planDate, d);
  const warnings = [];
  const changes = [];
  const unmatchedDates = [];

  for (const proposed of proposedDays || []) {
    const beforeDay = existingByDate.get(proposed.planDate);
    if (!beforeDay) {
      if (proposed?.planDate) unmatchedDates.push(String(proposed.planDate));
      continue;
    }
    const nextDayType = DAY_TYPES.includes(proposed.dayType) ? proposed.dayType : beforeDay.dayType;
    const nextEventType = EVENT_TYPES.includes(proposed.eventType) ? proposed.eventType : beforeDay.eventType;
    const dayTargets = calculateDailyTargets(profile, { dayType: nextDayType });

    let preFeastBuffer = null;
    let safeBufferKcal = 0;
    let safetyNotice = null;
    if (nextEventType === "feast" && Number(proposed.bufferKcal) > 0) {
      preFeastBuffer = computePreFeastBuffer({
        profile,
        baseTargetKcal: dayTargets.kcal,
        requestedBufferKcal: Number(proposed.bufferKcal),
        dayType: nextDayType,
      });
      safeBufferKcal = preFeastBuffer.cappedBufferKcal;
      if (preFeastBuffer.wasCapped) {
        safetyNotice = preFeastBuffer.notice;
        warnings.push(`${proposed.planDate}：${preFeastBuffer.notice}`);
      }
    }

    const before = {
      dayType: beforeDay.dayType,
      eventType: beforeDay.eventType,
      bufferKcal: beforeDay.bufferKcal,
      note: beforeDay.note,
    };
    const after = {
      dayType: nextDayType,
      eventType: nextEventType,
      bufferKcal: safeBufferKcal,
      note: String(proposed.note ?? beforeDay.note ?? "").trim().slice(0, 200),
    };

    const changed =
      before.dayType !== after.dayType ||
      before.eventType !== after.eventType ||
      before.bufferKcal !== after.bufferKcal ||
      before.note !== after.note;
    if (!changed) continue;

    changes.push({
      planDate: proposed.planDate,
      weekday: getIsoWeekday(proposed.planDate),
      before,
      after,
      preFeastBuffer,
      safetyNotice,
    });
  }

  const targetWeekStart =
    changes.length > 0 ? getMondayOfWeek(changes[0].planDate) : week.weekStartDate;

  return {
    weekStartDate: targetWeekStart,
    summary: String(summary || "").trim().slice(0, 140) ||
      (changes.length > 0 ? "已生成排班调整预览，确认后点击应用。" : "拟定排班与当前现状一致，无需改动。"),
    changes,
    warnings,
    unmatchedDates,
  };
}

/**
 * Unified Meal Meter v2 Assistant Agent Kernel powered by Vercel AI SDK 7 `ToolLoopAgent`.
 *
 * Security & correctness invariants:
 * - Every tool is either strictly read-only (`query_user_context`) or emits a confirmation preview card.
 * - Zero autonomous DB writes to meal_logs, weekly_schedules, or user_memories.
 * - All nutrition math, yield conversion, oil absorption, and IOC safety floors execute deterministically.
 */
export async function runMealMeterAgent({
  message = "",
  imageBuffer = null,
  imageMime = "image/jpeg",
  mealSlot = "lunch",
  oilTier = "normal",
  rinsed = false,
  draftSummary = "",
  profile,
  todayContext,
  trendContext,
  weekContext,
  nextWeekContext = null,
  userMemory = "",
  targetMeal = null,
  recentHistory = [],
  userID,
  repository,
  contextLoaders = {},
  apiKey,
  model,
  baseURL,
  timeoutMs = DEFAULT_AI_TIMEOUT_MS,
  fetchImpl = fetch,
  signal,
  stream = true,
  onDelta = null,
  onStatus = null,
}) {
  const cleanBaseURL = String(baseURL || "https://api.deepseek.com/v1").replace(/\/+$/, "");
  const normalizedOil = normalizeOilSelection(oilTier, rinsed);
  const safeSlot = MEAL_SLOTS.includes(mealSlot) ? mealSlot : "lunch";

  const provider = createOpenAICompatible({
    name: "meal-meter-llm",
    baseURL: cleanBaseURL,
    apiKey,
    fetch: fetchImpl,
    transformRequestBody: (body) => ({
      ...body,
      reasoning_effort: "none",
      thinking: { type: "disabled" },
    }),
  });
  const languageModel = provider.chatModel(model);

  let emittedCard = null;
  const toolTrace = [];

  const ingredientSchema = z.object({
    name: z.string().min(1).max(60).describe("基础食材名（禁止合并成模糊菜名）"),
    state: z.enum(FOOD_STATES).describe("准确的生熟状态枚举"),
    weightBasis: z.enum(WEIGHT_BASES).default("edible").describe("edible 可食部净重 / as_purchased 带皮带骨毛重"),
    grams: z.number().positive().max(3000).describe("实际克重（g）"),
    porosityClass: z.enum(POROSITY_CLASSES).default("none").describe("吸油孔隙分级"),
    kcal: z.number().nonnegative().max(10000),
    proteinG: z.number().nonnegative().max(500),
    carbsG: z.number().nonnegative().max(1000),
    fatG: z.number().nonnegative().max(500),
  });

  const tools = {
    preview_meal_log: tool({
      description:
        "当用户描述自己实际吃下/喝下的具体餐食，或上传餐食照片时调用。将餐食拆解为可核验的基础食材，程序会自动回查食物库、得率表与吸油矩阵生成待确认的记餐预览卡（绝不直接写库）。",
      inputSchema: z.object({
        title: z.string().min(1).max(80).describe("简短菜名"),
        logDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("默认今日；仅当用户明确提到昨天/昨晚/某天吃过时填写对应 YYYY-MM-DD 日期"),
        mealSlot: z.enum(MEAL_SLOTS).optional().describe("早/午/晚/加餐"),
        confidence: z.enum(["low", "medium", "high"]).default("medium"),
        summary: z.string().max(140).describe("一句人话总结"),
        ingredients: z.array(ingredientSchema).min(1).max(20),
      }),
      execute: async (args) => {
        const slot = MEAL_SLOTS.includes(args.mealSlot) ? args.mealSlot : safeSlot;
        const verifiedItems = [];

        for (const raw of args.ingredients) {
          const state = FOOD_STATES.includes(raw.state) ? raw.state : "ready_to_eat";
          const weightBasis = WEIGHT_BASES.includes(raw.weightBasis) ? raw.weightBasis : "edible";
          const porosityClass = POROSITY_CLASSES.includes(raw.porosityClass) ? raw.porosityClass : undefined;
          const lookup = repository
            ? await repository.findBestFoodMatch(userID, { name: raw.name, state })
            : { matchedFood: null, rawFoodFallback: null, yieldFactor: null };

          verifiedItems.push(
            verifyMealItem({
              rawItem: {
                name: raw.name,
                state,
                weightBasis,
                grams: Number(raw.grams) || 100,
                porosityClass,
                aiKcal: Number(raw.kcal) || 0,
                aiProteinG: Number(raw.proteinG) || 0,
                aiCarbsG: Number(raw.carbsG) || 0,
                aiFatG: Number(raw.fatG) || 0,
              },
              matchedFood: lookup.matchedFood,
              rawFoodFallback: lookup.rawFoodFallback,
              yieldFactor: lookup.yieldFactor,
              oilTier: normalizedOil.oilTier,
              rinsed: normalizedOil.rinsed,
            }),
          );
        }

        const totals = sumMealItems(verifiedItems);
        const needsConfirmation = verifiedItems.some((item) => item.needsConfirmation);
        const warnings = verifiedItems
          .filter((item) => item.needsConfirmation)
          .flatMap((item) => item.verificationNotes.map((n) => `${item.name}：${n}`));

        const confidence = needsConfirmation && args.confidence === "high" ? "medium" : args.confidence;
        const resolvedLogDate =
          args.logDate && /^\d{4}-\d{2}-\d{2}$/.test(args.logDate)
            ? args.logDate
            : todayContext.date;
        const preview = {
          title: String(args.title || "").trim().slice(0, 100) ||
            verifiedItems.map((i) => i.name).join(" + ").slice(0, 100),
          logDate: resolvedLogDate,
          mealSlot: slot,
          oilTier: normalizedOil.oilTier,
          rinsed: normalizedOil.rinsed,
          confidence,
          needsConfirmation,
          summary: String(args.summary || "").trim().slice(0, 140) ||
            "已完成食材拆解与权威库核验，确认后记入今日餐次。",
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

        emittedCard = { type: "meal_log_preview", payload: preview };
        return {
          status: "preview_ready",
          title: preview.title,
          mealSlot: preview.mealSlot,
          kcal: preview.totals.kcal,
          proteinG: preview.totals.proteinG,
          carbsG: preview.totals.carbsG,
          fatG: preview.totals.fatG,
          absorbedOilG: preview.totals.absorbedOilG,
          itemCount: preview.items.length,
          warnings: preview.warnings,
        };
      },
    }),

    preview_weekly_plan: tool({
      description:
        "当用户要求制定或调整本周/下周计划、安排训练日/休息日、报备聚餐蓄水、挪动出差或调整周排班时调用。支持本周与下周共 14 天范围，planDate 必须严格核对上下文中「本周 7 天现状」与「下周 7 天现状」对照表里的准确 YYYY-MM-DD（含跨年日期，如用户说「下周一」务必取下周表内标有（周一）的那一天，绝对不可错填成今日或周日）。程序会自动执行 IOC 安全底线校验并生成待确认的排班对比卡（绝不直接写库）。",
      inputSchema: z.object({
        summary: z.string().min(1).max(140).describe("一句人话排班思路或改动总结"),
        changes: z
          .array(
            z.object({
              planDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("必须严格取自上下文中本周或下周共 14 天日期"),
              dayType: z.enum(DAY_TYPES),
              eventType: z.enum(EVENT_TYPES),
              bufferKcal: z.number().nonnegative().max(1200).default(0).describe("仅聚餐日可填预留蓄水大卡（常规建议 300-350）"),
              note: z.string().max(120).optional().describe("简短备注，如 上肢力训 / 团队聚餐 / 外出游玩"),
            }),
          )
          .min(1)
          .max(14),
      }),
      execute: async (args) => {
        const preview = buildWeeklyPlanDiffPreview({
          week: weekContext,
          nextWeek: nextWeekContext,
          profile,
          summary: args.summary,
          proposedDays: args.changes,
        });
        if (preview.changes.length === 0) {
          return {
            status: "no_changes",
            changeCount: 0,
            unmatchedDates: preview.unmatchedDates,
            reason:
              preview.unmatchedDates.length > 0
                ? "部分日期超出本周与下周 14 天范围，请使用上下文对照表中提供的准确 YYYY-MM-DD 日期重新调用 preview_weekly_plan"
                : "拟定排班与当前现状完全一致，无需变更",
          };
        }
        emittedCard = { type: "weekly_plan_preview", payload: preview };
        return {
          status: "preview_ready",
          weekStartDate: preview.weekStartDate,
          changeCount: preview.changes.length,
          warnings: preview.warnings,
          unmatchedDates: preview.unmatchedDates,
          changes: preview.changes.map((c) => ({
            planDate: c.planDate,
            dayType: c.after.dayType,
            eventType: c.after.eventType,
            bufferKcal: c.after.bufferKcal,
            note: c.after.note,
          })),
        };
      },
    }),

    preview_meal_edit: tool({
      description:
        "当用户要求口语微调当前草稿或已选中餐食时调用（如“米饭少吃一半”“改成少油”“过一下水”“鸡胸肉改成 150 克”）。只输出改账预览卡供用户确认，绝不直接修改数据库。",
      inputSchema: z.object({
        title: z.string().max(100).optional(),
        oilTier: z.enum(["light", "normal", "heavy"]).optional(),
        rinsed: z.boolean().optional(),
        patchItemName: z.string().max(60).optional().describe("需调整克重的食材名称关键词"),
        grams: z.number().positive().max(2000).optional().describe("调整后的目标克重"),
        note: z.string().max(120).optional(),
      }),
      execute: async (args) => {
        const resolvedOil = normalizeOilSelection(
          args.oilTier ?? (targetMeal?.oilTier || normalizedOil.oilTier),
          args.rinsed ?? (targetMeal?.rinsed ?? normalizedOil.rinsed),
        );
        const payload = {
          mealId: targetMeal?.id ?? null,
          title: args.title || targetMeal?.title || undefined,
          oilTier: args.oilTier !== undefined || args.rinsed !== undefined ? resolvedOil.oilTier : undefined,
          rinsed: args.rinsed !== undefined ? resolvedOil.rinsed : undefined,
          patchItemName: args.patchItemName || undefined,
          grams: args.grams !== undefined ? Math.round(args.grams) : undefined,
          note: args.note || undefined,
        };
        emittedCard = { type: "meal_edit_preview", payload };
        return { status: "preview_ready", ...payload };
      },
    }),

    query_user_context: tool({
      description:
        "只读查询用户个人数据（本周排班、已沉淀常去好店、近 7 天餐食记录、本周弹性达标与跨周洞察），用于在回答营养咨询、进度复盘或推荐餐厅前获取真实依据。",
      inputSchema: z.object({
        scope: z.enum(["weekly_plan", "saved_places", "recent_meals", "weekly_insights"]),
      }),
      execute: async ({ scope }) => {
        if (scope === "weekly_plan") {
          const mapWeek = (w) =>
            w
              ? {
                  weekStartDate: w.weekStartDate,
                  days: w.days.map((d) => ({
                    planDate: d.planDate,
                    weekday: d.weekday,
                    dayType: d.dayType,
                    eventType: d.eventType,
                    bufferKcal: d.bufferKcal,
                    note: d.note,
                  })),
                }
              : null;
          return {
            thisWeek: mapWeek(weekContext),
            nextWeek: mapWeek(nextWeekContext),
          };
        }
        if (scope === "saved_places") {
          const places = contextLoaders.listSavedPlaces
            ? await contextLoaders.listSavedPlaces()
            : await repository.listSavedPlaces(userID);
          return {
            count: places.length,
            places: places.slice(0, 12).map((p) => ({
              name: p.name,
              category: p.category,
              avgCostCny: p.avgCostCny,
              visitCount: p.visitCount,
              dishes: (p.dishes || []).slice(0, 4).map((d) => ({
                name: d.name,
                kcal: d.kcal,
                proteinG: d.proteinG,
              })),
            })),
          };
        }
        if (scope === "recent_meals") {
          const meals = contextLoaders.listRecentMeals
            ? await contextLoaders.listRecentMeals()
            : [];
          return {
            count: meals.length,
            meals: meals.slice(0, 15).map((m) => ({
              date: m.logDate,
              slot: m.mealSlot,
              title: m.title,
              kcal: m.kcal,
              proteinG: m.proteinG,
            })),
          };
        }
        if (scope === "weekly_insights") {
          if (!contextLoaders.getWeeklyInsights) {
            return { available: false, reason: "insights loader unavailable" };
          }
          const insights = await contextLoaders.getWeeklyInsights();
          return {
            adherence: insights.adherence,
            dataDays: insights.patternAnalysis?.dataDays,
            unlocked: insights.patternAnalysis?.unlocked,
            patterns: (insights.patternAnalysis?.patterns || []).map((p) => ({
              title: p.title,
              detail: p.detail,
            })),
            summaryLines: insights.summaryLines,
          };
        }
        return {};
      },
    }),

    suggest_memory_update: tool({
      description:
        "当用户明确表达希望长期记住某个饮食偏好、常用餐具、常备食材或份量习惯（如“记住我蛋白粉一勺30克”“我外食习惯少油”）时调用。只生成建议条待用户点击记住，绝不直接写入记忆库。",
      inputSchema: z.object({
        proposedSummaryText: z.string().min(1).max(300),
        reason: z.string().max(120),
      }),
      execute: async (args) => {
        emittedCard = {
          type: "memory_suggestion",
          payload: {
            proposedSummaryText: args.proposedSummaryText.trim(),
            reason: args.reason.trim(),
          },
        };
        return { status: "queued_for_user_confirmation" };
      },
    }),
  };

  const formatWeekLines = (days) =>
    (days || [])
      .map(
        (d) =>
          `${d.planDate}（${CN_WEEKDAYS[d.weekday] || `周${d.weekday}`}）：${d.dayType === "training" ? "力训日" : "休息日"} / ${d.eventType}${d.bufferKcal ? ` 蓄水${d.bufferKcal}` : ""}${d.note ? `（${d.note}）` : ""}`,
      )
      .join("\n");

  const weekLines = formatWeekLines(weekContext?.days);
  const nextWeekBlock = nextWeekContext?.days?.length
    ? `\n【下周 7 天现状（周起始 ${nextWeekContext.weekStartDate}）】\n${formatWeekLines(nextWeekContext.days)}\n`
    : "";

  const todayWeekdayLabel = CN_WEEKDAYS[getIsoWeekday(todayContext.date)] || "";
  const instructions = `你是「食衡」内置饮食与训练营养助手。语气自然、简洁、克制、有科学依据。
【安全红线】你没有任何直接写入数据库的权限；所有记餐、改账、周排班与饮食记忆更新都必须通过对应工具生成预览卡片，由用户点击确认后才会生效。回复中不要声称“已帮你保存/已写入/已修改好”，应说“已生成预览，核对确认后即可生效”。

【用户档案与今日实时上下文】
- 档案：身高 ${profile?.heightCm ?? "未知"} cm、体重 ${profile?.weightKg ?? "未知"} kg、目标 ${profile?.goal === "gain" ? "增肌" : profile?.goal === "maintain" ? "维持/身体重组" : "减脂"}、偏好每周力训 ${profile?.trainingDaysPerWeek ?? 3} 天
- 今日：${todayContext.date}（${todayWeekdayLabel}，${todayContext.dayType === "training" ? "力训日" : "休息日"}），目标 ${todayContext.targets.kcal} kcal，已吃 ${todayContext.consumed.kcal} kcal，剩余 ${todayContext.remaining.kcal} kcal（蛋白剩 ${todayContext.remaining.proteinG}g / 碳水剩 ${todayContext.remaining.carbsG}g / 脂肪剩 ${todayContext.remaining.fatG}g）
- 趋势：最新体重 ${trendContext?.latestWeightKg ?? "暂无"} kg，20日EMA ${trendContext?.latestEmaKg ?? "暂无"} kg${trendContext?.fluctuation ? `（${trendContext.fluctuation.label}）` : ""}
- 个人饮食记忆：${userMemory || "（空）"}
${draftSummary ? `- 当前页面草稿：${draftSummary}\n` : ""}${targetMeal ? `- 当前选中餐食（ID: ${targetMeal.id}）：${targetMeal.title}（${targetMeal.kcal} kcal，油度 ${targetMeal.oilTier}，过水 ${targetMeal.rinsed ? "是" : "否"}）\n` : ""}
【本周 7 天现状（周起始 ${weekContext?.weekStartDate || todayContext.date}）】
${weekLines}
${nextWeekBlock}
【工具使用准则】
1. 营养/减脂/增肌/身体重组/进度/饮水/咖啡等普通提问：直接用 2-4 句简洁人话回答（需要历史数据时先调 \`query_user_context\`），绝对不要强行调用 \`preview_meal_log\`。
2. 描述实际吃下/喝下的具体食物或上传餐食图片：必须调用 \`preview_meal_log\`（准确拆解基础食材与生熟 state，若用户说昨天/昨晚吃过则传对应 \`logDate\`），工具返回后用 1 句简短话总结并提醒用户核对确认。
3. 制定/调整本周或下周计划、一三五练铁、聚餐蓄水、出差挪期：必须调用 \`preview_weekly_plan\`，planDate 必须严格核对上方「本周 7 天现状」与「下周 7 天现状」对照表中的准确 YYYY-MM-DD（含跨年日期，如用户说「下周 / 下周一…」或周末规划新一周务必取「下周 7 天现状」里的日期；「出去玩/聚会」可在 note 中写明，需要留热量缓冲时设为 feast）。若工具返回 \`status: "no_changes"\`，请检查日期是否匹配对照表并说明原因，不要声称已生成预览卡。
4. 口语微调当前草稿（如“改成少油”“过水”“米饭改120克”）：调用 \`preview_meal_edit\`。
5. 要求长期记住某个习惯/餐具/份量：调用 \`suggest_memory_update\`。`;

  const messages = recentHistory
    .filter((h) => h && (h.role === "user" || h.role === "assistant") && String(h.content || "").trim())
    .slice(-6)
    .map((h) => ({
      role: h.role,
      content: String(h.content).slice(0, 1200),
    }));

  const userText = String(message || "").trim() || (imageBuffer ? "请识别这张餐食照片的食材克重与烹调油" : "");
  if (imageBuffer && imageBuffer.length > 0) {
    const safeMime = /^image\/(jpeg|png|webp)$/.test(imageMime) ? imageMime : "image/jpeg";
    messages.push({
      role: "user",
      content: [
        { type: "text", text: userText },
        { type: "image", image: imageBuffer, mediaType: safeMime },
      ],
    });
  } else {
    messages.push({ role: "user", content: userText });
  }

  const agent = new ToolLoopAgent({
    model: languageModel,
    instructions,
    tools,
    stopWhen: isStepCount(4),
  });

  let replyText = "";
  if (stream) {
    const res = await agent.stream({
      messages,
      abortSignal: signal,
      timeout: timeoutMs,
    });
    for await (const part of res.stream) {
      if (part.type === "text-delta") {
        const chunk = part.text ?? part.textDelta ?? "";
        if (chunk) {
          replyText += chunk;
          if (onDelta) await onDelta(chunk);
        }
      } else if (part.type === "tool-call") {
        toolTrace.push(part.toolName);
        const statusText = TOOL_STATUS_LABELS[part.toolName];
        if (statusText && onStatus) await onStatus(statusText);
      } else if (part.type === "error") {
        throw part.error instanceof Error
          ? part.error
          : new Error(String(part.error || "AI 助手暂时不可用"));
      }
    }
  } else {
    const res = await agent.generate({
      messages,
      abortSignal: signal,
      timeout: timeoutMs,
    });
    replyText = String(res.text || "");
    for (const step of res.steps || []) {
      for (const tc of step.toolCalls || []) {
        if (tc?.toolName) toolTrace.push(tc.toolName);
      }
    }
  }

  // Strip any accidental legacy <CARD_JSON> tag if emitted without calling tools
  if (!emittedCard && replyText.includes("<CARD_JSON>")) {
    const extracted = extractAssistantCard(replyText);
    replyText = extracted.cleanText;
    if (extracted.card) emittedCard = extracted.card;
  }

  const trimmedReply = replyText.trim();
  if (!trimmedReply) {
    const fallback = buildCardFallbackReply(emittedCard);
    if (stream && onDelta) await onDelta(fallback);
    return { reply: fallback, card: emittedCard, toolCalls: toolTrace };
  }

  return {
    reply: trimmedReply,
    card: emittedCard,
    toolCalls: toolTrace,
  };
}
