import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.mjs";
import { MemoryRepository } from "../src/repository.mjs";
import { hashPassword } from "../src/security.mjs";
import { ocrLabelWithAI } from "../src/assistant.mjs";
import { planRemainingBudgetOptions } from "../src/nutritionDomain.mjs";
import { resolveDeepThinkMode, shouldAutoDeepThink } from "../src/agentKernel.mjs";

const baseConfig = {
  port: 0,
  databaseURL: "",
  appOrigin: "https://meal.test",
  corsOrigin: "https://meal.test",
  trustProxy: false,
  aiBaseURL: "https://llm.test/v1",
  aiKey: "sk-agent-test",
  aiModel: "deepseek-chat",
  aiVisionBaseURL: "",
  aiVisionKey: "",
  aiVisionModel: "",
  amapApiKey: "",
  amapMaxQps: 2,
  amapCacheTtlHours: 24,
  aiTimeoutMs: 10000,
  aiDailyLimit: 100,
  aiMaxConcurrent: 4,
  aiMaxQueue: 16,
  vapidPublicKey: "",
  vapidPrivateKey: "",
  vapidSubject: "mailto:test@meal.test",
  defaultTimezone: "Asia/Shanghai",
};

function makeSseResponse(chunks) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function makeTextChunks(text) {
  return [
    {
      id: "chatcmpl-1",
      object: "chat.completion.chunk",
      model: "deepseek-chat",
      choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
    },
    {
      id: "chatcmpl-1",
      object: "chat.completion.chunk",
      model: "deepseek-chat",
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    },
  ];
}

function makeToolCallChunks(toolCallId, name, argsObj) {
  return [
    {
      id: "chatcmpl-tc",
      object: "chat.completion.chunk",
      model: "deepseek-chat",
      choices: [
        {
          index: 0,
          delta: {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: toolCallId,
                type: "function",
                function: { name, arguments: JSON.stringify(argsObj) },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    },
    {
      id: "chatcmpl-tc",
      object: "chat.completion.chunk",
      model: "deepseek-chat",
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
    },
  ];
}

function makeJsonTextResponse(text) {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-json-1",
      object: "chat.completion",
      model: "deepseek-chat",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: text },
          finish_reason: "stop",
        },
      ],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function makeJsonToolCallResponse(toolCallId, name, argsObj) {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-json-tc",
      object: "chat.completion",
      model: "deepseek-chat",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: toolCallId,
                type: "function",
                function: { name, arguments: JSON.stringify(argsObj) },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

async function createAuthedUser(app, repository, username = "alice") {
  const passwordHash = await hashPassword("Pass1234567!");
  const user = await repository.createUser({ username, passwordHash, displayName: username });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username, password: "Pass1234567!" },
  });
  const { token } = login.json();
  return { user, headers: { authorization: `Bearer ${token}` } };
}

test("Vercel AI SDK ToolLoopAgent：普通营养问答直接流式回复，零误报 502、零写库", async () => {
  const repository = new MemoryRepository();
  const seenBodies = [];
  const fetchImpl = async (_url, opts) => {
    seenBodies.push(JSON.parse(opts.body));
    return makeSseResponse(makeTextChunks("黑咖啡几乎不含热量（约 2–5 kcal），不加糖奶无需记账。"));
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository);

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: { ...alice.headers, accept: "text/event-stream" },
    payload: { message: "早起喝黑咖啡算热量吗？" },
  });

  assert.equal(res.statusCode, 200);
  assert.match(res.headers["content-type"], /text\/event-stream/);
  assert.match(res.body, /event: delta/);
  assert.match(res.body, /黑咖啡几乎不含热量/);
  assert.match(res.body, /event: done/);
  assert.ok(seenBodies[0].tools?.length >= 5, "应向模型暴露受控工具集");
  assert.equal(seenBodies[0].reasoning_effort, "none");
  assert.equal(
    (await repository.listMealsInRange(alice.user.id, "2020-01-01", "2030-01-01")).length,
    0,
  );
  await app.close();
});

test("Vercel AI SDK ToolLoopAgent：记餐描述触发 preview_meal_log 工具并输出确定性校验卡（不写库）", async () => {
  const repository = new MemoryRepository();
  let callIndex = 0;
  const fetchImpl = async () => {
    callIndex += 1;
    if (callIndex === 1) {
      return makeSseResponse(
        makeToolCallChunks("call_meal_1", "preview_meal_log", {
          title: "水煮鸡胸配米饭",
          mealSlot: "lunch",
          confidence: "high",
          summary: "高蛋白低脂午餐",
          ingredients: [
            {
              name: "熟鸡胸肉",
              state: "cooked_boiled",
              weightBasis: "edible",
              grams: 180,
              porosityClass: "dense",
              kcal: 282,
              proteinG: 55.8,
              carbsG: 0.9,
              fatG: 5.8,
            },
            {
              name: "熟米饭",
              state: "cooked_steamed",
              weightBasis: "edible",
              grams: 160,
              porosityClass: "none",
              kcal: 186,
              proteinG: 4.2,
              carbsG: 41.4,
              fatG: 0.5,
            },
          ],
        }),
      );
    }
    return makeSseResponse(
      makeTextChunks("已为你生成午餐预览卡，核对克重和油度后点确认即可记入。"),
    );
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository);

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: { ...alice.headers, accept: "text/event-stream" },
    payload: { message: "午饭吃了180克水煮鸡胸肉和160克米饭", date: "2026-12-27" },
  });

  assert.equal(res.statusCode, 200);
  assert.match(res.body, /event: status/);
  assert.match(res.body, /event: card/);
  assert.match(res.body, /"type":"meal_log_preview"/);
  assert.match(res.body, /水煮鸡胸配米饭/);
  assert.match(res.body, /event: done/);
  assert.equal(callIndex, 2);
  // Strict red line: ZERO direct writes to meal_logs
  assert.equal(
    (await repository.listMealsInRange(alice.user.id, "2020-01-01", "2030-01-01")).length,
    0,
  );
  await app.close();
});

test("Vercel AI SDK ToolLoopAgent：周计划指令触发 preview_weekly_plan 并执行 IOC 350 kcal 安全封顶（不写库）", async () => {
  const repository = new MemoryRepository();
  let callIndex = 0;
  const fetchImpl = async () => {
    callIndex += 1;
    if (callIndex === 1) {
      return makeJsonToolCallResponse("call_plan_1", "preview_weekly_plan", {
        summary: "一三五力训，周五晚聚餐温和预留缓冲",
        changes: [
          {
            planDate: "2026-12-21",
            dayType: "training",
            eventType: "normal",
            bufferKcal: 0,
            note: "上肢力训",
          },
          {
            planDate: "2026-12-25",
            dayType: "training",
            eventType: "feast",
            bufferKcal: 600,
            note: "团队聚餐",
          },
        ],
      });
    }
    return makeJsonTextResponse("已排好本周计划并守住安全蓄水底线，确认后应用生效。");
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository);

  await app.inject({
    method: "PUT",
    url: "/api/v1/profile",
    headers: alice.headers,
    payload: {
      sex: "male",
      age: 28,
      heightCm: 180,
      weightKg: 72,
      activityLevel: "moderate",
      goal: "maintain",
    },
  });

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: {
      message: "帮我制定这周计划，一三五力训，周五晚聚餐留600大卡",
      date: "2026-12-27",
      stream: false,
    },
  });

  assert.equal(res.statusCode, 200);
  const json = res.json();
  assert.equal(json.card?.type, "weekly_plan_preview");
  const friChange = json.card.payload.changes.find((c) => c.planDate === "2026-12-25");
  assert.ok(friChange, "应包含周五聚餐变更");
  assert.ok(
    friChange.after.bufferKcal <= 350,
    `应按 IOC 红线封顶 <= 350 kcal，实际 ${friChange.after.bufferKcal}`,
  );
  assert.ok(json.card.payload.warnings.length >= 1, "应附带安全封顶提示");
  // Strict red line: ZERO direct writes to weekly_schedules
  assert.equal(
    (await repository.listWeeklySchedules(alice.user.id, "2026-12-21", "2026-12-27")).length,
    0,
  );
  await app.close();
});

test("Vercel AI SDK ToolLoopAgent：query_user_context 只读工具严格按 user_id 隔离读取个人好店", async () => {
  const repository = new MemoryRepository();
  const aliceApp = await buildApp({
    config: baseConfig,
    repository,
    fetchImpl: async (_url, opts) => {
      const reqBody = JSON.parse(opts.body);
      const hasToolMsg = reqBody.messages.some((m) => m.role === "tool");
      if (!hasToolMsg) {
        return makeJsonToolCallResponse("call_ctx_1", "query_user_context", {
          scope: "saved_places",
        });
      }
      const toolMsg = reqBody.messages.find((m) => m.role === "tool");
      const contentStr =
        typeof toolMsg.content === "string" ? toolMsg.content : JSON.stringify(toolMsg.content);
      assert.match(contentStr, /Alice常去潮汕牛肉/);
      assert.doesNotMatch(contentStr, /Bob私密餐厅/);
      return makeJsonTextResponse("你常去的「Alice常去潮汕牛肉」最适合今晚补蛋白。");
    },
    logger: false,
  });

  const alice = await createAuthedUser(aliceApp, repository, "alice");
  const bob = await createAuthedUser(aliceApp, repository, "bob");
  await repository.upsertSavedPlace(alice.user.id, {
    poiId: "POI_ALICE",
    name: "Alice常去潮汕牛肉",
    category: "火锅",
    avgCostCny: 72,
  });
  await repository.upsertSavedPlace(bob.user.id, {
    poiId: "POI_BOB",
    name: "Bob私密餐厅",
    category: "日料",
    avgCostCny: 120,
  });

  const res = await aliceApp.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "我存了哪些常去好店？", stream: false },
  });

  assert.equal(res.statusCode, 200);
  assert.match(res.json().reply, /Alice常去潮汕牛肉/);
  assert.deepEqual(res.json().toolCalls, ["query_user_context"]);
  await aliceApp.close();
});

test("POST /api/v1/assistant/parse-meal 非食物空食材返回 422 NO_INGREDIENTS_FOUND 而非 502", async () => {
  const repository = new MemoryRepository();
  const fetchImpl = async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "非食物咨询",
                confidence: "low",
                summary: "未包含具体食材",
                ingredients: [],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository);

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: alice.headers,
    payload: { description: "我180cm 72kg 应该减脂还是重组" },
  });

  assert.equal(res.statusCode, 422);
  assert.equal(res.json().code, "NO_INGREDIENTS_FOUND");
  await app.close();
});

test("GET/DELETE /api/v1/assistant/history 严格按 user_id 隔离读写与清空", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository, "alice");
  const bob = await createAuthedUser(app, repository, "bob");

  await repository.saveConversationTurn(alice.user.id, {
    role: "user",
    mode: "agent",
    content: "Alice 午餐吃了什么",
  });
  await repository.saveConversationTurn(alice.user.id, {
    role: "assistant",
    mode: "agent",
    content: "Alice 回答",
  });
  await repository.saveConversationTurn(bob.user.id, {
    role: "user",
    mode: "agent",
    content: "Bob 私密提问",
  });

  const aliceGet = await app.inject({
    method: "GET",
    url: "/api/v1/assistant/history?limit=10",
    headers: alice.headers,
  });
  assert.equal(aliceGet.statusCode, 200);
  assert.equal(aliceGet.json().messages.length, 2);
  assert.equal(aliceGet.json().messages[0].content, "Alice 午餐吃了什么");

  const delRes = await app.inject({
    method: "DELETE",
    url: "/api/v1/assistant/history",
    headers: alice.headers,
  });
  assert.equal(delRes.statusCode, 200);
  assert.equal(delRes.json().ok, true);
  assert.equal(delRes.json().deleted, 2);

  const aliceAfter = await app.inject({
    method: "GET",
    url: "/api/v1/assistant/history",
    headers: alice.headers,
  });
  assert.equal(aliceAfter.json().messages.length, 0);

  const bobAfter = await app.inject({
    method: "GET",
    url: "/api/v1/assistant/history",
    headers: bob.headers,
  });
  assert.equal(bobAfter.json().messages.length, 1);
  assert.equal(bobAfter.json().messages[0].content, "Bob 私密提问");

  await app.close();
});

test("PUT /api/v1/profile 支持 sex/age/activityLevel 并重算代谢护栏", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository, "alice");

  const res = await app.inject({
    method: "PUT",
    url: "/api/v1/profile",
    headers: alice.headers,
    payload: { sex: "female", age: 30, heightCm: 165, weightKg: 58, activityLevel: "very_active" },
  });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.profile.sex, "female");
  assert.equal(body.profile.age, 30);
  assert.equal(body.profile.activityLevel, "very_active");
  await app.close();
});

test("agentKernel 系统提示包含准确中文星期日期对照（2026-12-25 为周五）", async () => {
  const repository = new MemoryRepository();
  let capturedSystem = "";
  const fetchImpl = async (_url, opts) => {
    const reqBody = JSON.parse(opts.body);
    const sysMsg = reqBody.messages.find((m) => m.role === "system");
    capturedSystem =
      typeof sysMsg?.content === "string" ? sysMsg.content : JSON.stringify(sysMsg?.content || "");
    return makeJsonTextResponse("好的，周五是 2026-12-25。");
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "alice");

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "周五是哪天？", date: "2026-12-27", stream: false },
  });
  assert.equal(res.statusCode, 200);
  assert.match(capturedSystem, /2026-12-25（周五）/);
  assert.match(capturedSystem, /2026-12-27（周日/);
  await app.close();
});

test("跨周排班预览：周日规划下周（含跨年 2027-01）正确归属 2026-12-28 周且不写库", async () => {
  const repository = new MemoryRepository();
  let callIndex = 0;
  const fetchImpl = async (_url, opts) => {
    callIndex += 1;
    if (callIndex === 1) {
      const reqBody = JSON.parse(opts.body);
      const sysMsg = reqBody.messages.find((m) => m.role === "system");
      const sysText =
        typeof sysMsg?.content === "string"
          ? sysMsg.content
          : JSON.stringify(sysMsg?.content || "");
      assert.match(sysText, /下周 7 天现状/);
      assert.match(sysText, /2026-12-28（周一）/);
      assert.match(sysText, /2027-01-03（周日）/);
      return makeJsonToolCallResponse("call_next_wk", "preview_weekly_plan", {
        summary: "已规划下周力训、出差与周末外出",
        changes: [
          {
            planDate: "2026-12-28",
            dayType: "training",
            eventType: "normal",
            bufferKcal: 0,
            note: "力量训练",
          },
          {
            planDate: "2026-12-29",
            dayType: "rest",
            eventType: "travel",
            bufferKcal: 0,
            note: "出差",
          },
          {
            planDate: "2026-12-30",
            dayType: "rest",
            eventType: "travel",
            bufferKcal: 0,
            note: "出差",
          },
          {
            planDate: "2026-12-31",
            dayType: "training",
            eventType: "normal",
            bufferKcal: 0,
            note: "力量训练",
          },
          {
            planDate: "2027-01-02",
            dayType: "rest",
            eventType: "feast",
            bufferKcal: 300,
            note: "出去玩",
          },
        ],
      });
    }
    return makeJsonTextResponse("已生成下周排班预览，确认后即可应用生效。");
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "alice");

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: {
      message: "下周一准备立训，周二，周三应该要出差，周四的话可以周五，周六周日的话应该都是出去玩",
      date: "2026-12-27",
      stream: false,
    },
  });

  assert.equal(res.statusCode, 200);
  const json = res.json();
  assert.equal(json.card?.type, "weekly_plan_preview");
  assert.equal(json.card.payload.weekStartDate, "2026-12-28");
  assert.ok(json.card.payload.changes.length >= 4);
  assert.equal(
    (await repository.listWeeklySchedules(alice.user.id, "2026-12-28", "2027-01-03")).length,
    0,
  );
  await app.close();
});

test("preview_weekly_plan 变更数为 0 时拒发空预览卡（card === null）", async () => {
  const repository = new MemoryRepository();
  let callIndex = 0;
  const fetchImpl = async () => {
    callIndex += 1;
    if (callIndex === 1) {
      return makeJsonToolCallResponse("call_empty_wk", "preview_weekly_plan", {
        summary: "测试越界日期",
        changes: [
          {
            planDate: "2029-05-01",
            dayType: "training",
            eventType: "normal",
            bufferKcal: 0,
            note: "无效日期",
          },
        ],
      });
    }
    return makeJsonTextResponse("日期超出本周与下周范围，请重新确认日期。");
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "alice");

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "排 2029 年五一计划", date: "2026-12-27", stream: false },
  });

  assert.equal(res.statusCode, 200);
  assert.equal(res.json().card, null);
  await app.close();
});

test("POST /api/v1/meals 过滤临时 blob: 图片地址并保留合法 JPEG 缩略图 Data URL", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository, "alice");

  const blobRes = await app.inject({
    method: "POST",
    url: "/api/v1/meals",
    headers: alice.headers,
    payload: {
      date: "2026-12-27",
      mealSlot: "lunch",
      title: "测试裂图过滤",
      oilTier: "light",
      rinsed: false,
      photoUrl: "blob:https://meal.test/abc-123",
      items: [
        {
          name: "鸡胸肉",
          grams: 150,
          state: "cooked_boiled",
          kcal: 240,
          proteinG: 45,
          carbsG: 0,
          fatG: 5,
        },
      ],
    },
  });
  assert.equal(blobRes.statusCode, 201);
  assert.equal(blobRes.json().meal.photoUrl, null);

  const thumb = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
  const thumbRes = await app.inject({
    method: "POST",
    url: "/api/v1/meals",
    headers: alice.headers,
    payload: {
      date: "2026-12-27",
      mealSlot: "dinner",
      title: "测试缩略图保留",
      oilTier: "light",
      rinsed: false,
      photoUrl: thumb,
      items: [
        {
          name: "牛肉",
          grams: 120,
          state: "cooked_boiled",
          kcal: 220,
          proteinG: 30,
          carbsG: 0,
          fatG: 10,
        },
      ],
    },
  });
  assert.equal(thumbRes.statusCode, 201);
  assert.equal(thumbRes.json().meal.photoUrl, thumb);
  await app.close();
});

test("AI 深度中枢：单轮多图上传 2 张营养表并直接记餐，严格采用实拍营养表数值且零写库", async () => {
  const repository = new MemoryRepository();
  let callIndex = 0;
  const fetchImpl = async (_url, opts) => {
    callIndex += 1;
    const body = JSON.parse(opts.body);
    if (callIndex === 1) {
      // 确认多图 part 被送入模型
      const userMsgs = body.messages.filter((m) => m.role === "user");
      const lastContent = userMsgs[userMsgs.length - 1]?.content;
      assert.ok(Array.isArray(lastContent), "多图请求应发送 multimodal 数组内容");
      const imgParts = lastContent.filter((p) => p.type === "image_url" || p.type === "file");
      assert.equal(imgParts.length, 2, "应同时传递 2 张图片");

      return new Response(
        JSON.stringify({
          id: "multi-tc-1",
          object: "chat.completion",
          model: "deepseek-chat",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "tc_lbl_1",
                    type: "function",
                    function: {
                      name: "preview_food_label",
                      arguments: JSON.stringify({
                        name: "低脂鲜牛奶",
                        brand: "光明",
                        basis: "per_100g",
                        servingSizeG: 100,
                        energyValue: 180,
                        energyUnit: "kJ",
                        proteinG: 3.4,
                        carbsG: 4.9,
                        fatG: 1.0,
                        netContentG: 250,
                        netContentNote: "整瓶 250ml",
                      }),
                    },
                  },
                  {
                    id: "tc_lbl_2",
                    type: "function",
                    function: {
                      name: "preview_food_label",
                      arguments: JSON.stringify({
                        name: "全麦吐司面包",
                        brand: "山姆",
                        basis: "per_100g",
                        servingSizeG: 100,
                        energyValue: 1004,
                        energyUnit: "kJ",
                        proteinG: 10.5,
                        carbsG: 42.0,
                        fatG: 3.2,
                        netContentG: 50,
                        netContentNote: "每片约 50g",
                      }),
                    },
                  },
                ],
              },
              finish_reason: "tool_calls",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (callIndex === 2) {
      return makeJsonToolCallResponse("tc_meal_from_lbl", "preview_meal_log", {
        title: "吐司蛋奶简餐",
        mealSlot: "lunch",
        confidence: "high",
        summary: "按两张实拍营养表核算",
        ingredients: [
          {
            name: "全麦吐司面包",
            state: "ready_to_eat",
            weightBasis: "edible",
            grams: 50,
            porosityClass: "none",
            fromScannedLabel: true,
            labelName: "全麦吐司面包",
            kcal: 120,
            proteinG: 5.3,
            carbsG: 21,
            fatG: 1.6,
          },
          {
            name: "低脂鲜牛奶",
            state: "ready_to_eat",
            weightBasis: "edible",
            grams: 250,
            porosityClass: "none",
            fromScannedLabel: true,
            labelName: "低脂鲜牛奶",
            kcal: 108,
            proteinG: 8.5,
            carbsG: 12.3,
            fatG: 2.5,
          },
        ],
      });
    }
    return makeJsonTextResponse("已按实拍营养表生成 2 张收录卡和 1 张记餐预览卡。");
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "alice");

  const boundary = "----MealMeterMultiImgBoundary";
  const fakeJpeg = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x11, 0x22,
    0xff, 0xd9,
  ]);
  const parts = [
    `--${boundary}\r\nContent-Disposition: form-data; name="message"\r\n\r\n我吃了1片50克这个面包和1瓶250克这个牛奶\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="stream"\r\n\r\nfalse\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="milk.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
  ];
  const payloadBuf = Buffer.concat([
    Buffer.from(parts.join("")),
    fakeJpeg,
    Buffer.from(
      `\r\n--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="bread.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
    ),
    fakeJpeg,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: {
      ...alice.headers,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload: payloadBuf,
  });

  assert.equal(res.statusCode, 200);
  const json = res.json();
  assert.equal(json.cards?.length, 3, `应同时返回 3 张卡片，实际 ${json.cards?.length}`);
  assert.equal(json.cards[0].type, "food_label_preview");
  assert.equal(json.cards[1].type, "food_label_preview");
  const mealCard = json.cards.find((c) => c.type === "meal_log_preview");
  assert.ok(mealCard, "应包含 meal_log_preview");
  const milkItem = mealCard.payload.items.find((it) => it.name.includes("牛奶"));
  assert.equal(milkItem.source, "实拍营养表", "实拍营养表食材应跳过通用库覆盖");
  assert.ok(
    Math.abs(milkItem.kcal - 108) <= 5,
    `低脂鲜牛奶 250g 应约 108 kcal，实际 ${milkItem.kcal}`,
  );
  assert.equal(
    (await repository.listMealsInRange(alice.user.id, "2020-01-01", "2030-01-01")).length,
    0,
  );
  await app.close();
});

test("AI 深度中枢：连续两次 ocr-label 会话入库，后续 /agent 系统提示自动携带两份营养表", async () => {
  const repository = new MemoryRepository();
  let capturedSystem = "";
  let ocrStep = 0;

  const fetchImpl = async (url, opts) => {
    const reqBody = JSON.parse(opts.body);
    if (String(url).includes("/chat/completions")) {
      const msgText = JSON.stringify(reqBody.messages || []);
      if (msgText.includes("OCR 解析器")) {
        ocrStep += 1;
        return makeJsonTextResponse(
          JSON.stringify(
            ocrStep === 1
              ? {
                  name: "特浓低脂牛奶",
                  brand: "测试牧场",
                  basis: "per_100g",
                  servingSizeG: 100,
                  energyValue: 180,
                  energyUnit: "kJ",
                  proteinG: 3.5,
                  carbsG: 4.8,
                  fatG: 1.0,
                  netContentG: 250,
                  netContentNote: "整盒 250ml",
                }
              : {
                  name: "高纤全麦面包",
                  brand: "测试烘焙",
                  basis: "per_100g",
                  servingSizeG: 100,
                  energyValue: 1050,
                  energyUnit: "kJ",
                  proteinG: 11.2,
                  carbsG: 43.0,
                  fatG: 3.0,
                  netContentG: 50,
                  netContentNote: "每片 50g",
                },
          ),
        );
      }
      const sysMsg = reqBody.messages.find((m) => m.role === "system");
      capturedSystem = String(sysMsg?.content || "");
      return makeJsonTextResponse("我已看到你刚拍的牛奶和面包营养表。");
    }
    return makeJsonTextResponse("OK");
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "alice");

  const r1 = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/ocr-label",
    headers: alice.headers,
    payload: { rawText: "每100ml 能量 180kJ 蛋白质 3.5g 脂肪 1.0g 碳水化合物 4.8g" },
  });
  assert.equal(r1.statusCode, 200);
  const r2 = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/ocr-label",
    headers: alice.headers,
    payload: { rawText: "每100g 能量 1050kJ 蛋白质 11.2g 脂肪 3.0g 碳水化合物 43.0g" },
  });
  assert.equal(r2.statusCode, 200);

  const agentRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "我刚拍了哪些营养表？", stream: false },
  });
  assert.equal(agentRes.statusCode, 200);
  assert.match(capturedSystem, /特浓低脂牛奶/);
  assert.match(capturedSystem, /高纤全麦面包/);
  assert.match(capturedSystem, /250g\/ml/);
  await app.close();
});

test("AI 深度中枢：体重、恢复方案、档案修改、删餐(user_id隔离)、食物模板检索全走预览卡零写库", async () => {
  const repository = new MemoryRepository();
  const aliceApp = await buildApp({
    config: baseConfig,
    repository,
    fetchImpl: async (_url, opts) => {
      const body = JSON.parse(opts.body);
      const userMsgs = body.messages.filter((m) => m.role === "user");
      const lastUserText = JSON.stringify(userMsgs[userMsgs.length - 1] ?? {});
      const hasTool = body.messages.some((m) => m.role === "tool");
      if (hasTool) {
        const toolStr = JSON.stringify(body.messages.filter((m) => m.role === "tool"));
        if (lastUserText.includes("Bob 的餐")) {
          assert.match(toolStr, /not_found/, "跨用户删餐必须被 user_id 隔离拒绝");
        }
        return makeJsonTextResponse("已完成校验并生成对应卡片。");
      }
      if (lastUserText.includes("71.5")) {
        return makeJsonToolCallResponse("tc_w", "preview_weight_log", { weightKg: 71.5 });
      }
      if (lastUserText.includes("火锅吃超")) {
        return makeJsonToolCallResponse("tc_rem", "preview_remediation", { excessKcal: 600 });
      }
      if (lastUserText.includes("改成减脂")) {
        return makeJsonToolCallResponse("tc_prof", "preview_profile_update", {
          goal: "cut",
          weightKg: 71,
        });
      }
      if (lastUserText.includes("模板")) {
        return makeJsonToolCallResponse("tc_lk", "lookup_food_and_templates", { query: "鸡胸" });
      }
      if (lastUserText.includes("Bob 的餐")) {
        const bobMealId = lastUserText.match(
          /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
        )?.[0];
        return makeJsonToolCallResponse("tc_del", "preview_meal_delete", { mealId: bobMealId });
      }
      return makeJsonTextResponse("ok");
    },
    logger: false,
  });

  const alice = await createAuthedUser(aliceApp, repository, "alice");
  const bob = await createAuthedUser(aliceApp, repository, "bob");
  const bobMeal = await repository.createMeal(bob.user.id, {
    logDate: "2026-12-27",
    mealSlot: "lunch",
    title: "Bob 秘密午餐",
    oilTier: "normal",
    rinsed: false,
    kcal: 600,
    proteinG: 30,
    carbsG: 60,
    fatG: 20,
    items: [],
  });

  const wRes = await aliceApp.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "今早空腹 71.5 公斤", date: "2026-12-27", stream: false },
  });
  assert.equal(wRes.json().card?.type, "weight_log_preview");
  assert.equal((await repository.listWeightLogs(alice.user.id, 30)).length, 0);

  const remRes = await aliceApp.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "火锅吃超了 600 大卡怎么恢复", date: "2026-12-27", stream: false },
  });
  assert.equal(remRes.json().card?.type, "remediation_preview");
  assert.ok(remRes.json().card.payload.options.length >= 3);

  const profRes = await aliceApp.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "把我目标改成减脂，体重 71kg", date: "2026-12-27", stream: false },
  });
  assert.equal(profRes.json().card?.type, "profile_update_preview");
  assert.ok(profRes.json().card.payload.afterTargets.kcal > 0);

  const lkRes = await aliceApp.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "查下我常吃模板里的鸡胸", date: "2026-12-27", stream: false },
  });
  assert.deepEqual(lkRes.json().toolCalls, ["lookup_food_and_templates"]);

  const delRes = await aliceApp.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: `删掉 Bob 的餐 ${bobMeal.id}`, date: "2026-12-27", stream: false },
  });
  assert.equal(delRes.json().card, null);
  assert.ok(await repository.getMealById(bob.user.id, bobMeal.id), "Bob 的餐食必须完好无损");

  await aliceApp.close();
});

test("AI 深度中枢防幻觉护栏：模型跳过 preview_remediation 空口编造方案时仍确定性兜底发卡且零写库", async () => {
  const repository = new MemoryRepository();
  const fetchImpl = async () =>
    makeJsonTextResponse(
      "已启动恢复方案引擎，生成 A/B/C 三套方案选择卡：超出 600 kcal，默认分 3 天温和摊平。",
    );

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "alice");

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: {
      message: "今晚火锅吃超了 600 大卡，帮我算下怎么恢复",
      date: "2026-12-27",
      stream: false,
    },
  });

  assert.equal(res.statusCode, 200);
  const json = res.json();
  assert.equal(json.card?.type, "remediation_preview");
  assert.equal(json.card.payload.excessKcal, 600);
  assert.ok(json.card.payload.options.length >= 3);
  assert.ok(json.toolCalls.includes("preview_remediation_fallback"));
  assert.match(json.reply, /IOC 安全底线/);
  assert.equal(
    (await repository.listMealsInRange(alice.user.id, "2020-01-01", "2030-01-01")).length,
    0,
  );
  assert.equal(
    (await repository.listWeeklySchedules(alice.user.id, "2026-12-21", "2026-12-27")).length,
    0,
  );
  await app.close();
});

test("AI 深度中枢通用防伪造纠偏：模型空口声称已生成记餐预览卡时自动以 tool_choice='required' 重试发卡", async () => {
  const repository = new MemoryRepository();
  const seenToolChoices = [];
  let callIndex = 0;

  const fetchImpl = async (_url, opts) => {
    callIndex += 1;
    const reqBody = JSON.parse(opts.body);
    seenToolChoices.push(reqBody.tool_choice ?? null);
    if (callIndex === 1) {
      // 确保历史对话不再平铺进 system 指令，而是作为独立对话消息放入 messages 数组
      const sysMsg = reqBody.messages.find((m) => m.role === "system");
      assert.doesNotMatch(String(sysMsg?.content || ""), /近期对话背景/);
      assert.doesNotMatch(String(sysMsg?.content || ""), /上一轮回复：已生成预览卡/);
      const historyAssistantMsgs = reqBody.messages.filter((m) => m.role === "assistant");
      assert.equal(historyAssistantMsgs.length, 1);
      assert.match(String(historyAssistantMsgs[0]?.content || ""), /上一轮回复：已生成预览卡/);
      return makeJsonTextResponse("已生成记餐预览卡，核对确认后即可生效。");
    }
    assert.equal(reqBody.tool_choice, "required", "纠偏重试必须携带 tool_choice: 'required'");
    return makeJsonToolCallResponse("tc_retry_meal", "preview_meal_log", {
      title: "燕麦配水煮蛋",
      mealSlot: "breakfast",
      confidence: "high",
      summary: "高纤蛋白早餐",
      ingredients: [
        {
          name: "熟鸡蛋",
          state: "cooked_boiled",
          weightBasis: "edible",
          grams: 100,
          porosityClass: "none",
          kcal: 144,
          proteinG: 12.8,
          carbsG: 1.1,
          fatG: 9.8,
        },
      ],
    });
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "alice");
  await repository.saveConversationTurn(alice.user.id, {
    role: "assistant",
    mode: "agent",
    content: "上一轮回复：已生成预览卡",
  });

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: {
      message: "早饭吃了两个水煮蛋",
      date: "2026-12-27",
      stream: false,
    },
  });

  assert.equal(res.statusCode, 200);
  const json = res.json();
  assert.equal(json.card?.type, "meal_log_preview");
  assert.deepEqual(json.toolCalls, ["preview_meal_log"]);
  assert.equal(seenToolChoices[1], "required");
  assert.equal(
    (await repository.listMealsInRange(alice.user.id, "2020-01-01", "2030-01-01")).length,
    0,
  );
  await app.close();
});

test("个人扫码食物库 team_foods：系统提示透传、空关键词检索、scope=team_foods、品牌/同义词搜索与跨 state 精确记餐", async () => {
  const repository = new MemoryRepository();
  let capturedSystem = "";
  let toolOutputs = [];

  const fetchImpl = async (_url, opts) => {
    const reqBody = JSON.parse(opts.body);
    const sysMsg = reqBody.messages.find((m) => m.role === "system");
    if (sysMsg) capturedSystem = String(sysMsg.content || "");
    const userMsgs = reqBody.messages.filter((m) => m.role === "user");
    const lastUserText = JSON.stringify(userMsgs[userMsgs.length - 1] ?? {});
    const toolMsgs = reqBody.messages.filter((m) => m.role === "tool");
    if (toolMsgs.length > 0) {
      toolOutputs.push(JSON.stringify(toolMsgs));
      return makeJsonTextResponse("已核对扫码食物库并生成对应结果。");
    }
    if (lastUserText.includes("lookup空搜")) {
      return makeJsonToolCallResponse("tc_lk_empty", "lookup_food_and_templates", { query: "" });
    }
    if (lastUserText.includes("ctx查库")) {
      return makeJsonToolCallResponse("tc_ctx_tf", "query_user_context", { scope: "team_foods" });
    }
    if (lastUserText.includes("吃吐司")) {
      return makeJsonToolCallResponse("tc_meal_tf", "preview_meal_log", {
        title: "吐司配纯牛乳",
        mealSlot: "breakfast",
        confidence: "high",
        summary: "扫码食物库精确计算",
        ingredients: [
          {
            name: "酵母蛋白全麦吐司",
            state: "cooked_baked",
            weightBasis: "edible",
            grams: 50,
            porosityClass: "none",
            kcal: 120,
            proteinG: 5,
            carbsG: 20,
            fatG: 1,
          },
          {
            name: "牛奶",
            labelName: "伊利 全脂灭菌纯牛乳",
            state: "ready_to_eat",
            weightBasis: "edible",
            grams: 250,
            porosityClass: "none",
            kcal: 160,
            proteinG: 8,
            carbsG: 12,
            fatG: 9,
          },
        ],
      });
    }
    return makeJsonTextResponse("ok");
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "alice");

  await repository.createTeamFood(alice.user.id, {
    name: "全脂灭菌纯牛乳",
    brand: "伊利",
    state: "ready_to_eat",
    kcalPer100g: 74.6,
    proteinPer100g: 3.6,
    carbsPer100g: 5.2,
    fatPer100g: 4.4,
  });
  await repository.createTeamFood(alice.user.id, {
    name: "酵母蛋白全麦吐司",
    brand: "BCPARK 碧翠园",
    state: "ready_to_eat",
    kcalPer100g: 257.6,
    proteinPer100g: 15.6,
    carbsPer100g: 38.2,
    fatPer100g: 1.8,
  });

  // 1. lookup_food_and_templates with empty query still returns both teamFoods & system prompt includes them
  const lkRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "lookup空搜", date: "2026-12-27", stream: false },
  });
  assert.equal(lkRes.statusCode, 200);
  assert.match(capturedSystem, /全脂灭菌纯牛乳/);
  assert.match(capturedSystem, /酵母蛋白全麦吐司/);
  assert.match(toolOutputs[0], /全脂灭菌纯牛乳/);
  assert.match(toolOutputs[0], /酵母蛋白全麦吐司/);

  // 2. query_user_context(scope="team_foods") returns both items
  toolOutputs = [];
  const ctxRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "ctx查库", date: "2026-12-27", stream: false },
  });
  assert.equal(ctxRes.statusCode, 200);
  assert.match(toolOutputs[0], /伊利/);
  assert.match(toolOutputs[0], /BCPARK 碧翠园/);

  // 3. preview_meal_log locks onto team_foods even when state differs (cooked_baked vs ready_to_eat)
  const mealRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "吃吐司", date: "2026-12-27", stream: false },
  });
  assert.equal(mealRes.statusCode, 200);
  const mealCard = mealRes.json().card;
  assert.equal(mealCard?.type, "meal_log_preview");
  const toastItem = mealCard.payload.items.find((i) => i.name.includes("吐司"));
  const milkItem = mealCard.payload.items.find((i) => i.name.includes("牛奶"));
  assert.equal(toastItem.source, "扫码食物库");
  assert.equal(milkItem.source, "扫码食物库");
  assert.ok(
    Math.abs(toastItem.kcal - 128.8) <= 1,
    `50g 吐司应约 128.8 kcal，实际 ${toastItem.kcal}`,
  );
  assert.ok(
    Math.abs(milkItem.kcal - 186.5) <= 1,
    `250g 纯牛乳应约 186.5 kcal，实际 ${milkItem.kcal}`,
  );
  assert.equal(
    (await repository.listMealsInRange(alice.user.id, "2020-01-01", "2030-01-01")).length,
    0,
  );

  // 4. GET /api/v1/foods/search matches brand ("伊利") and synonym ("面包" -> 吐司) with Tier 0 first
  const brandRes = await app.inject({
    method: "GET",
    url: "/api/v1/foods/search?q=%E4%BC%8A%E5%88%A9",
    headers: alice.headers,
  });
  assert.equal(brandRes.statusCode, 200);
  assert.equal(brandRes.json().foods[0]?.name, "全脂灭菌纯牛乳");
  assert.equal(brandRes.json().foods[0]?.tier, 0);

  const synRes = await app.inject({
    method: "GET",
    url: "/api/v1/foods/search?q=%E9%9D%A2%E5%8C%85",
    headers: alice.headers,
  });
  assert.equal(synRes.statusCode, 200);
  assert.equal(synRes.json().foods[0]?.name, "酵母蛋白全麦吐司");
  assert.equal(synRes.json().foods[0]?.tier, 0);

  await app.close();
});

test("线上会话回归：OCR 小勺克重保留与缺失回退、口语预览卡防伪造重试、team_foods 优先于旧实拍 OCR", async () => {
  // 1a. Explicit mini-scoop (servingUnit="勺", servingSizeG=25, servingUnitG=5) must be preserved as 5
  const ocrExplicit = await ocrLabelWithAI({
    imageBuffer: null,
    apiKey: "sk-test",
    model: "vision-test",
    baseURL: "https://llm.test/v1",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          id: "ocr-scoop-explicit",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: JSON.stringify({
                  name: "乳清蛋白粉",
                  brand: "京东京造",
                  basis: "per_serving",
                  servingSizeG: 25,
                  energyValue: 400.5,
                  energyUnit: "kJ",
                  proteinG: 19.8,
                  carbsG: 1.8,
                  fatG: 0.9,
                  servingUnit: "勺",
                  servingUnitG: 5,
                  netContentG: 600,
                }),
              },
              finish_reason: "stop",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  assert.equal(ocrExplicit.servingUnit, "勺");
  assert.equal(ocrExplicit.servingUnitG, 5);

  // 1b. Missing servingUnitG falls back cleanly to explicit label servingSizeG=25
  const ocrFallback = await ocrLabelWithAI({
    imageBuffer: null,
    apiKey: "sk-test",
    model: "vision-test",
    baseURL: "https://llm.test/v1",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          id: "ocr-scoop-fallback",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: JSON.stringify({
                  name: "乳清蛋白粉",
                  brand: "京东京造",
                  basis: "per_serving",
                  servingSizeG: 25,
                  energyValue: 400.5,
                  energyUnit: "kJ",
                  proteinG: 19.8,
                  carbsG: 1.8,
                  fatG: 0.9,
                  servingUnit: "勺",
                  servingUnitG: null,
                  netContentG: 600,
                }),
              },
              finish_reason: "stop",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  assert.equal(ocrFallback.servingUnit, "勺");
  assert.equal(ocrFallback.servingUnitG, 25);

  // 2. Colloquial false card claim ("我先给你一版预览卡") triggers toolChoice="required" retry
  const repository = new MemoryRepository();
  let callCount = 0;
  let retrySawRequired = false;
  const fetchRetry = async (_url, opts) => {
    callCount += 1;
    const body = JSON.parse(opts.body);
    if (callCount === 1) {
      return makeJsonTextResponse("我先给你一版预览卡，按常见的 2 勺出。");
    }
    if (body.tool_choice === "required") retrySawRequired = true;
    const hasTool = body.messages.some((m) => m.role === "tool");
    if (hasTool) return makeJsonTextResponse("已补齐预览卡。");
    return makeJsonToolCallResponse("tc-r1", "preview_meal_log", {
      title: "补蛋白粉",
      mealSlot: "snack",
      confidence: "high",
      summary: "用已收录蛋白粉补齐蛋白缺口",
      oilTier: "normal",
      rinsed: false,
      ingredients: [
        {
          name: "乳清蛋白粉",
          grams: 50,
          state: "ready_to_eat",
          weightBasis: "edible",
          porosityClass: "none",
          kcal: 191,
          proteinG: 39.5,
          carbsG: 3.6,
          fatG: 1.8,
          fromScannedLabel: true,
        },
      ],
    });
  };
  const app = await buildApp({
    config: baseConfig,
    repository,
    fetchImpl: fetchRetry,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  // Seed canonical team_foods (382.9 / 79.1) + stale OCR conversation (rounded 383 / 79)
  await repository.createTeamFood(alice.user.id, {
    name: "乳清蛋白粉",
    brand: "京东京造",
    state: "ready_to_eat",
    servingUnit: "勺",
    servingSizeG: 25,
    kcalPer100g: 382.9,
    proteinPer100g: 79.1,
    carbsPer100g: 7.3,
    fatPer100g: 3.6,
  });
  await repository.saveConversationTurn(alice.user.id, {
    role: "assistant",
    mode: "ocr_label",
    content: "[实拍营养表] 京东京造 乳清蛋白粉",
    cardPayload: {
      type: "food_label_preview",
      payload: {
        name: "乳清蛋白粉",
        brand: "京东京造",
        per100g: { kcal: 399, proteinG: 70, carbsG: 10, fatG: 8 },
      },
    },
  });

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "今天的余量已录入食品中选择", date: "2026-12-27", stream: false },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(
    retrySawRequired,
    true,
    "口语「我先给你一版预览卡」必须触发 toolChoice='required' 重试",
  );
  const mealCard = res.json().cards?.find((c) => c.type === "meal_log_preview");
  assert.ok(mealCard, "重试后必须真实生成 meal_log_preview 卡片");
  const whey = mealCard.payload.items[0];
  assert.equal(whey.source, "扫码食物库", "已收录 team_foods 必须优先于旧 OCR 历史记录");
  assert.equal(whey.foodTier, 0);
  assert.ok(
    Math.abs(whey.kcal - 191.5) <= 1,
    `应按 team_foods 382.9 kcal/100g 算 50g ≈ 191.5，实际 ${whey.kcal}`,
  );

  await app.close();
});

test("preview_meal_log 自动合并重复同源食材行（避免 15g + 45g 拆分）", async () => {
  const repository = new MemoryRepository();
  const fetchImpl = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.messages.some((m) => m.role === "tool")) {
      return makeJsonTextResponse("已合并并生成预览卡。");
    }
    return makeJsonToolCallResponse("tc-dup", "preview_meal_log", {
      title: "乳清蛋白粉加餐",
      mealSlot: "snack",
      confidence: "high",
      summary: "蛋白粉合并核验",
      oilTier: "light",
      rinsed: false,
      ingredients: [
        {
          name: "乳清蛋白粉",
          grams: 15,
          state: "ready_to_eat",
          weightBasis: "edible",
          porosityClass: "none",
          kcal: 57.4,
          proteinG: 11.9,
          carbsG: 1.1,
          fatG: 0.5,
        },
        {
          name: "乳清蛋白粉",
          grams: 45,
          state: "ready_to_eat",
          weightBasis: "edible",
          porosityClass: "none",
          kcal: 172.3,
          proteinG: 35.6,
          carbsG: 3.3,
          fatG: 1.6,
        },
      ],
    });
  };
  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository);
  await repository.createTeamFood(alice.user.id, {
    name: "乳清蛋白粉",
    brand: "京东京造",
    state: "ready_to_eat",
    servingUnit: "勺",
    servingSizeG: 5,
    kcalPer100g: 382.9,
    proteinPer100g: 79.1,
    carbsPer100g: 7.3,
    fatPer100g: 3.6,
  });

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "记一下 60 克乳清蛋白粉", date: "2026-12-27", stream: false },
  });
  assert.equal(res.statusCode, 200);
  const mealCard = res.json().cards?.find((c) => c.type === "meal_log_preview");
  assert.ok(mealCard);
  assert.equal(mealCard.payload.items.length, 1, "同源乳清蛋白粉应合并为 1 行");
  assert.equal(mealCard.payload.items[0].grams, 60);
  assert.ok(Math.abs(mealCard.payload.items[0].kcal - 229.7) <= 1);
  assert.ok(Math.abs(mealCard.payload.items[0].proteinG - 47.5) <= 0.5);
  await app.close();
});

test("planRemainingBudgetOptions：确定性双方案、脂肪护栏排除全脂奶、边界场景", () => {
  const profile = { weightKg: 72.5, timezone: "Asia/Shanghai" };
  const teamFoods = [
    {
      id: "30000000-0000-4000-8000-000000000001",
      name: "乳清蛋白粉",
      brand: "京东京造",
      state: "dried",
      servingUnit: "勺",
      servingSizeG: 5,
      kcalPer100g: 382.9,
      proteinPer100g: 79.1,
      carbsPer100g: 7.3,
      fatPer100g: 3.6,
    },
    {
      id: "30000000-0000-4000-8000-000000000002",
      name: "酵母蛋白全麦吐司",
      brand: "BCPARK 碧翠园",
      state: "ready_to_eat",
      servingUnit: "袋",
      servingSizeG: 50,
      kcalPer100g: 257.6,
      proteinPer100g: 15.6,
      carbsPer100g: 38.2,
      fatPer100g: 1.8,
    },
    {
      id: "30000000-0000-4000-8000-000000000003",
      name: "全脂灭菌纯牛乳",
      brand: "伊利",
      state: "ready_to_eat",
      servingUnit: "盒",
      servingSizeG: 250,
      kcalPer100g: 74.6,
      proteinPer100g: 3.6,
      carbsPer100g: 5.2,
      fatPer100g: 4.4,
    },
  ];

  // Exact live user scenario: fat negative -> whole milk excluded, deterministic Option A & B
  const live = planRemainingBudgetOptions({
    profile,
    remaining: { kcal: 480, proteinG: 58.4, carbsG: 84.8, fatG: -7.8 },
    teamFoods,
    mealSlot: "snack",
    date: "2026-12-27",
  });
  assert.equal(live.fatTight, true);
  assert.equal(live.maxMealProteinG, 40);
  assert.equal(live.options.length, 2);
  assert.equal(live.excludedItems.length, 1);
  assert.equal(live.excludedItems[0].name, "全脂灭菌纯牛乳");

  const optA = live.options.find((o) => o.id === "light_protein");
  const optB = live.options.find((o) => o.id === "balanced_combo");
  assert.ok(optA && optB);
  assert.equal(optA.displayItems[0].grams, 40);
  assert.match(optA.displayItems[0].unitLabel, /8 勺/);
  assert.equal(optB.displayItems[0].grams, 100);
  assert.match(optB.displayItems[0].unitLabel, /2 袋/);
  assert.equal(optB.displayItems[1].grams, 30);
  assert.match(optB.displayItems[1].unitLabel, /6 勺/);
  assert.ok(optB.totals.kcal <= 480);
  assert.ok(optB.totals.proteinG <= 40);
  assert.ok(optB.totals.fatG <= 4);
  assert.equal(optB.recommended, true);

  // Large remaining budget still respects single-meal cap
  const large = planRemainingBudgetOptions({
    profile,
    remaining: { kcal: 1990, proteinG: 140, carbsG: 200, fatG: 50 },
    teamFoods,
    mealSlot: "snack",
    date: "2026-12-27",
  });
  assert.equal(large.options.length, 2);
  assert.ok(large.options.every((o) => o.totals.kcal <= 550));

  // Tiny remaining budget returns empty options with calm note
  const tiny = planRemainingBudgetOptions({
    profile,
    remaining: { kcal: 50, proteinG: 5, carbsG: 5, fatG: 2 },
    teamFoods,
    mealSlot: "snack",
    date: "2026-12-27",
  });
  assert.equal(tiny.options.length, 0);
  assert.ok(tiny.note && tiny.note.includes("达标"));

  // Empty teamFoods falls back cleanly to lean canonical defaults
  const fallback = planRemainingBudgetOptions({
    profile,
    remaining: { kcal: 480, proteinG: 45, carbsG: 60, fatG: 10 },
    teamFoods: [],
    mealSlot: "snack",
    date: "2026-12-27",
  });
  assert.equal(fallback.options.length, 2);
  assert.ok(fallback.options[0].displayItems[0].name.includes("鸡胸肉"));
  assert.ok(fallback.options[1].displayItems[0].name.includes("吐司"));
});

test("按需深思考：自动意图分流、手动覆盖、SSE 不泄漏 reasoning_content、goal_plan 阶段卡片", async () => {
  // 1. Pure helpers
  assert.equal(shouldAutoDeepThink("午饭吃了两片吐司和一盒牛奶"), false);
  assert.equal(shouldAutoDeepThink("今天还需要补些什么"), false);
  assert.equal(shouldAutoDeepThink("我该减脂还是增肌？帮我定个阶段目标计划"), true);
  assert.equal(shouldAutoDeepThink("最近遇到平台期了，帮我深度分析"), true);
  assert.equal(resolveDeepThinkMode({ deepThink: true, message: "午饭吃了鸡胸肉" }), true);
  assert.equal(resolveDeepThinkMode({ deepThink: false, message: "帮我定个目标计划" }), false);

  // 2. Non-stream deepThink: true sends thinking:enabled (no reasoning_effort:none) and emits goal_plan phasePlan
  const repository = new MemoryRepository();
  const capturedBodies = [];
  const fetchImpl = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    capturedBodies.push(body);
    const isStream = Boolean(body.stream);
    const hasTool = body.messages.some((m) => m.role === "tool");

    if (isStream) {
      if (hasTool) {
        return makeSseResponse([
          {
            id: "s-1",
            object: "chat.completion.chunk",
            model: "deepseek-chat",
            choices: [
              {
                index: 0,
                delta: { role: "assistant", reasoning_content: "INTERNAL_SECRET_REASONING" },
                finish_reason: null,
              },
            ],
          },
          ...makeTextChunks("建议先进行 8 周干净减脂。"),
        ]);
      }
      return makeSseResponse([
        {
          id: "s-0",
          object: "chat.completion.chunk",
          model: "deepseek-chat",
          choices: [
            {
              index: 0,
              delta: { role: "assistant", reasoning_content: "STEP0_THINKING" },
              finish_reason: null,
            },
          ],
        },
        ...makeToolCallChunks("tc-gp-s", "preview_energy_calibration", {
          mode: "goal_plan",
          goal: "cut",
          goalRatePct: -16,
          targetTdeeKcal: 2200,
          proteinGPerKg: 2.0,
          fatGPerKg: 0.75,
          trainingDayCarbSplit: true,
          stageName: "阶段一：干净减脂",
          durationWeeks: 8,
          milestoneTarget: "体脂降至 16-17%",
          checkinRule: "每两周看均重与腰围",
        }),
      ]);
    }

    if (hasTool) return makeJsonTextResponse("建议先做 8 周干净减脂。");
    return makeJsonToolCallResponse("tc-gp", "preview_energy_calibration", {
      mode: "goal_plan",
      goal: "cut",
      goalRatePct: -16,
      targetTdeeKcal: 2200,
      proteinGPerKg: 2.0,
      fatGPerKg: 0.75,
      trainingDayCarbSplit: true,
      stageName: "阶段一：干净减脂",
      durationWeeks: 8,
      milestoneTarget: "体脂降至 16-17%",
      checkinRule: "每两周看均重与腰围",
    });
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "alice_dt");

  const nonStreamRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: {
      message: "我180cm 72kg，该减脂还是增肌？帮我定目标计划",
      date: "2026-12-27",
      stream: false,
    },
  });
  assert.equal(nonStreamRes.statusCode, 200);
  const json = nonStreamRes.json();
  assert.equal(json.deepThinkUsed, true);
  assert.equal(capturedBodies[0].thinking?.type, "enabled");
  assert.equal(capturedBodies[0].reasoning_effort, undefined);
  const calCard = json.cards?.find((c) => c.type === "energy_calibration_preview");
  assert.ok(calCard);
  assert.equal(calCard.payload.phasePlan?.stageName, "阶段一：干净减脂");
  assert.equal(calCard.payload.phasePlan?.durationWeeks, 8);
  assert.ok(calCard.payload.phasePlan?.expectedWeeklyDeltaKg < 0);
  assert.equal(calCard.payload.patch.proteinGPerKg, 2.0);
  assert.equal(calCard.payload.patch.fatGPerKg, 0.75);

  // 3. SSE stream emits 正在深度思考… status and NEVER leaks reasoning_content into delta
  const sseRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "帮我详细复盘一下", date: "2026-12-27", stream: true },
  });
  assert.equal(sseRes.statusCode, 200);
  assert.match(sseRes.body, /正在深度思考…/);
  assert.doesNotMatch(sseRes.body, /INTERNAL_SECRET_REASONING/);
  assert.doesNotMatch(sseRes.body, /STEP0_THINKING/);
  assert.match(sseRes.body, /"deepThinkUsed":true/);

  await app.close();
});

test("防模糊误匹配 + 显式 foodId 锁定 + 炒菜重油吸油护栏（复现 2026-12-28 午饭场景）", async () => {
  const repository = new MemoryRepository();
  repository.canonicalFoods.push({
    id: "99999999-0000-4000-8000-000000000099",
    name: "青椒炒牛肉（炒熟）",
    aliases: [],
    category: "protein_lean",
    state: "cooked_stirfried",
    ediblePct: 100,
    porosityClass: "dense",
    kcalPer100g: 158,
    proteinPer100g: 15.2,
    carbsPer100g: 3.5,
    fatPer100g: 9.2,
    fiberPer100g: 0,
    sodiumMgPer100g: 420,
    source: "cfct6",
    tier: 1,
    sourceCode: "CFCT-TEST",
    yieldCategory: null,
  });

  let savedToastId = "";
  let currentOilTier = "light";
  const fetchImpl = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.messages.some((m) => m.role === "tool")) {
      return makeJsonTextResponse("已生成精准预览卡。");
    }
    return makeJsonToolCallResponse("tc-lunch-fix", "preview_meal_log", {
      title: "盒饭午饭",
      mealSlot: "lunch",
      oilTier: currentOilTier,
      confidence: "medium",
      summary: "精确核算本底与炒菜吸油",
      ingredients: [
        {
          name: "皮蛋",
          state: "ready_to_eat",
          weightBasis: "edible",
          grams: 30,
          porosityClass: "none",
          kcal: 51,
          proteinG: 4.3,
          carbsG: 1.4,
          fatG: 3.2,
        },
        {
          name: "青椒",
          state: "cooked_stirfried",
          weightBasis: "edible",
          grams: 45,
          porosityClass: "none",
          kcal: 10,
          proteinG: 0.4,
          carbsG: 2.1,
          fatG: 0.1,
        },
        {
          name: "牛肉（炒）",
          state: "cooked_stirfried",
          weightBasis: "edible",
          grams: 100,
          porosityClass: "dense",
          kcal: 200,
          proteinG: 20,
          carbsG: 2,
          fatG: 12,
        },
        {
          name: "米饭",
          state: "cooked_steamed",
          weightBasis: "edible",
          grams: 250,
          porosityClass: "none",
          kcal: 290,
          proteinG: 6.5,
          carbsG: 64.8,
          fatG: 0.8,
        },
        {
          foodId: savedToastId,
          name: "全麦吐司加餐",
          state: "ready_to_eat",
          weightBasis: "edible",
          grams: 50,
          porosityClass: "none",
          kcal: 100,
          proteinG: 5,
          carbsG: 15,
          fatG: 1,
        },
      ],
    });
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "alice_strict");
  const toast = await repository.createTeamFood(alice.user.id, {
    name: "酵母蛋白全麦吐司",
    brand: "BCPARK 碧翠园",
    state: "ready_to_eat",
    servingUnit: "袋",
    servingSizeG: 50,
    kcalPer100g: 257.6,
    proteinPer100g: 15.6,
    carbsPer100g: 38.2,
    fatPer100g: 1.8,
  });
  savedToastId = toast.id;

  // Verify human UI search no longer matches 皮蛋 -> 酵母蛋白全麦吐司 via single char overlap
  const uiSearch = await repository.searchFoods(alice.user.id, {
    q: "皮蛋",
    state: "ready_to_eat",
  });
  assert.ok(!uiSearch.some((f) => f.id === toast.id), "搜索皮蛋不应匹配酵母蛋白全麦吐司");

  // 1. Light oil run
  currentOilTier = "light";
  const lightRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "记午饭盒饭少油", date: "2026-12-28", stream: false },
  });
  assert.equal(lightRes.statusCode, 200);
  const lightCard = lightRes.json().cards.find((c) => c.type === "meal_log_preview");
  assert.ok(lightCard);

  // 2. Heavy oil run
  currentOilTier = "heavy";
  const heavyRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "记午饭盒饭重油", date: "2026-12-28", stream: false },
  });
  assert.equal(heavyRes.statusCode, 200);
  const heavyCard = heavyRes.json().cards.find((c) => c.type === "meal_log_preview");
  assert.ok(heavyCard);

  const pidan = heavyCard.payload.items.find((i) => i.name === "皮蛋");
  const pepper = heavyCard.payload.items.find((i) => i.name === "青椒");
  const beef = heavyCard.payload.items.find((i) => i.name === "牛肉（炒）");
  const rice = heavyCard.payload.items.find((i) => i.name === "米饭");
  const lockedToast = heavyCard.payload.items.find((i) => i.name === "全麦吐司加餐");

  // Strict matching assertions
  assert.equal(pidan.source, "ai_estimate", "皮蛋绝不能被酵母蛋白全麦吐司覆盖");
  assert.equal(pidan.absorbedOilG, 0);
  assert.ok(pidan.carbsG < 3, `皮蛋碳水应保持约 1.4g，实际 ${pidan.carbsG}`);
  assert.equal(pepper.source, "ai_estimate", "青椒绝不能被复合菜青椒炒牛肉覆盖");
  assert.equal(lockedToast.source, "扫码食物库", "显式 foodId 必须精确锁定扫码食物库");
  assert.equal(lockedToast.foodId, toast.id);
  assert.ok(Math.abs(lockedToast.kcal - 128.8) <= 0.5);

  // Heavy vs light oil assertions
  assert.equal(rice.absorbedOilG, 0, "蒸米饭即使重油也不额外加炒油");
  assert.ok(pepper.absorbedOilG > 0, "炒青椒漏填 porosityClass 时必须保守兜底计入吸油");
  assert.ok(beef.absorbedOilG > 0, "炒牛肉必须计入吸油");
  assert.ok(heavyCard.payload.totals.absorbedOilG > lightCard.payload.totals.absorbedOilG);
  assert.ok(heavyCard.payload.totals.kcal > lightCard.payload.totals.kcal);
  assert.ok(heavyCard.payload.totals.fatG > lightCard.payload.totals.fatG);

  await app.close();
});

test("Agent explicit AI cookingOilG creates transparent oil row without double-counting food items, and oil-tier edit scales only oil", async () => {
  const repository = new MemoryRepository();
  const fetchImpl = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.messages.some((m) => m.role === "tool")) {
      return makeJsonTextResponse("已生成盒饭预览卡，烹调油已单独列出方便微调。");
    }
    return makeJsonToolCallResponse("call_explicit_oil_1", "preview_meal_log", {
      title: "盒饭：米饭 + 小炒牛肉 + 菜苔",
      mealSlot: "lunch",
      oilTier: "heavy",
      cookingOilG: 20,
      confidence: "high",
      summary: "已拆解食材并单独估算烹调油 20g。",
      ingredients: [
        {
          name: "米饭",
          state: "cooked_steamed",
          weightBasis: "edible",
          grams: 250,
          porosityClass: "none",
          kcal: 290,
          proteinG: 6.5,
          carbsG: 64.8,
          fatG: 0.8,
        },
        {
          name: "牛肉（炒）",
          state: "cooked_stirfried",
          weightBasis: "edible",
          grams: 100,
          porosityClass: "dense",
          kcal: 161,
          proteinG: 30.4,
          carbsG: 0.3,
          fatG: 4.0,
        },
        {
          name: "菜苔",
          state: "cooked_stirfried",
          weightBasis: "edible",
          grams: 150,
          porosityClass: "dense",
          kcal: 35,
          proteinG: 2.7,
          carbsG: 5.4,
          fatG: 0.6,
        },
      ],
    });
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "explicit_oil_user");

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "记午饭偏油盒饭", date: "2026-12-28", stream: false },
  });
  assert.equal(res.statusCode, 200);
  const card = res.json().cards.find((c) => c.type === "meal_log_preview");
  assert.ok(card);

  const items = card.payload.items;
  const beef = items.find((i) => i.name === "牛肉（炒）");
  const veg = items.find((i) => i.name === "菜苔");
  const oil = items.find((i) => i.source === "ai_oil_estimate");
  assert.ok(oil, "应生成独立透明的烹调油条目");
  assert.equal(oil.grams, 20);
  assert.equal(oil.fatG, 20);
  assert.equal(oil.kcal, 180);
  assert.equal(beef.absorbedOilG, 0, "有显式烹调油条目时，炒牛肉不再隐式叠油");
  assert.equal(veg.absorbedOilG, 0, "有显式烹调油条目时，炒菜苔不再隐式叠油");
  assert.equal(veg.fatG, 0.6, "菜苔只保留无油本底脂肪，绝不再算出 24g");
  assert.equal(beef.source, "cfct+yield", "牛肉（炒）应通过瘦牛肉生食+得率折算锁定无油本底");
  assert.equal(card.payload.totals.absorbedOilG, 20);

  // Save meal, then PATCH oilTier from heavy -> light and verify only cooking oil scales (no hidden overlay)
  const createRes = await app.inject({
    method: "POST",
    url: "/api/v1/meals",
    headers: alice.headers,
    payload: {
      date: "2026-12-28",
      mealSlot: "lunch",
      title: card.payload.title,
      oilTier: "heavy",
      rinsed: false,
      items,
    },
  });
  assert.equal(createRes.statusCode, 201);
  const savedMeal = createRes.json().meal;

  const patchRes = await app.inject({
    method: "PATCH",
    url: `/api/v1/meals/${savedMeal.id}`,
    headers: alice.headers,
    payload: { oilTier: "light", rinsed: false },
  });
  assert.equal(patchRes.statusCode, 200);
  const patchedMeal = patchRes.json().meal;
  const patchedOil = patchedMeal.items.find((i) => i.source === "ai_oil_estimate");
  const patchedVeg = patchedMeal.items.find((i) => i.name === "菜苔");
  assert.ok(
    patchedOil.grams < 12 && patchedOil.grams > 7,
    `heavy(20g) -> light 应缩放到约 8.9g，实际 ${patchedOil.grams}`,
  );
  assert.equal(patchedVeg.absorbedOilG, 0);
  assert.equal(patchedVeg.fatG, 0.6);

  await app.close();
});

test("草稿优先护栏：存在未保存草稿时说「苹果去掉」强制改草稿而非误改已记餐；显式改已记餐时自动清理标题并带出 logDate；失败不留孤立用户消息", async () => {
  const repository = new MemoryRepository();
  let callIndex = 0;
  let savedMealIdForHallucination = "";
  let shouldFailUpstream = false;

  const fetchImpl = async () => {
    if (shouldFailUpstream) {
      return new Response("upstream failure", { status: 500 });
    }
    callIndex += 1;
    if (callIndex === 1) {
      // Simulate LLM hallucinating saved mealId even though user only said "苹果去掉" with active draft!
      return makeJsonToolCallResponse("tc_draft_guard", "preview_meal_edit", {
        mealId: savedMealIdForHallucination,
        removeItemName: "苹果",
      });
    }
    if (callIndex === 2) {
      return makeJsonTextResponse("已从当前早餐草稿中去掉苹果。");
    }
    if (callIndex === 3) {
      // User explicitly asks to edit saved breakfast -> allowed to edit saved_meal
      return makeJsonToolCallResponse("tc_saved_edit", "preview_meal_edit", {
        mealId: savedMealIdForHallucination,
        removeItemName: "苹果",
      });
    }
    return makeJsonTextResponse("已生成修改已记早餐的确认卡。");
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository);

  const created = await app.inject({
    method: "POST",
    url: "/api/v1/meals",
    headers: alice.headers,
    payload: {
      date: "2026-12-28",
      mealSlot: "breakfast",
      title: "早餐：吐司+牛奶+2个水煮蛋+苹果",
      oilTier: "normal",
      rinsed: false,
      items: [
        {
          name: "酵母蛋白全麦吐司",
          state: "ready_to_eat",
          weightBasis: "edible",
          grams: 50,
          porosityClass: "none",
          kcal: 129,
          proteinG: 7.8,
          carbsG: 19.1,
          fatG: 0.9,
        },
        {
          name: "鸡蛋",
          state: "cooked_boiled",
          weightBasis: "edible",
          grams: 100,
          porosityClass: "none",
          kcal: 144,
          proteinG: 12.8,
          carbsG: 1.1,
          fatG: 9.8,
        },
        {
          name: "苹果",
          state: "raw",
          weightBasis: "edible",
          grams: 150,
          porosityClass: "none",
          kcal: 78,
          proteinG: 0.5,
          carbsG: 20.7,
          fatG: 0.3,
        },
      ],
    },
  });
  assert.equal(created.statusCode, 201);
  savedMealIdForHallucination = created.json().meal.id;

  // 1. Active unsaved draft + casual "苹果去掉" -> deterministic guard MUST force mode="draft"
  const draftRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: {
      message: "苹果去掉",
      date: "2026-12-28",
      draftSummary:
        "草稿「早餐：吐司+牛奶+2个水煮蛋+苹果」：酵母蛋白全麦吐司50g、鸡蛋100g、苹果150g（油度 常规）",
      stream: false,
    },
  });
  assert.equal(draftRes.statusCode, 200);
  const draftCard = draftRes.json().card;
  assert.equal(draftCard.type, "meal_edit_preview");
  assert.equal(draftCard.payload.mode, "draft", "有未保存草稿时绝不能误改已入库餐食");
  assert.equal(draftCard.payload.mealId, null);
  assert.equal(draftCard.payload.removeItemName, "苹果");

  // 2. Explicit saved meal edit -> allowed, strips +苹果 from title, includes logDate
  const savedRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: {
      message: "把已记的早餐里的苹果去掉",
      date: "2026-12-28",
      draftSummary:
        "草稿「早餐：吐司+牛奶+2个水煮蛋+苹果」：酵母蛋白全麦吐司50g、鸡蛋100g、苹果150g（油度 常规）",
      stream: false,
    },
  });
  assert.equal(savedRes.statusCode, 200);
  const savedCard = savedRes.json().card;
  assert.equal(savedCard.type, "meal_edit_preview");
  assert.equal(savedCard.payload.mode, "saved_meal");
  assert.equal(savedCard.payload.logDate, "2026-12-28");
  assert.equal(savedCard.payload.after.title, "早餐：吐司+牛奶+2个水煮蛋");
  assert.equal(savedCard.payload.patchPayload.title, "早餐：吐司+牛奶+2个水煮蛋");
  assert.equal(savedCard.payload.patchPayload.items.length, 2);

  // 3. Upstream failure leaves ZERO orphan user message in conversation history
  const beforeHistory = await repository.listRecentConversations(alice.user.id, 20);
  shouldFailUpstream = true;
  const failRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "这条失败消息不该孤立落库", date: "2026-12-29", stream: false },
  });
  assert.equal(failRes.statusCode, 502);
  const afterHistory = await repository.listRecentConversations(alice.user.id, 20);
  assert.equal(afterHistory.length, beforeHistory.length);

  await app.close();
});

test("服务端防双重叠油与生产环境真实今日护栏：旧缓存前端传回叠油项自动剥离，生产环境忽略过期 date", async () => {
  const repository = new MemoryRepository();
  let capturedSystem = "";
  const fetchImpl = async (_url, opts) => {
    const reqBody = JSON.parse(opts.body);
    const sysMsg = reqBody.messages.find((m) => m.role === "system");
    capturedSystem =
      typeof sysMsg?.content === "string" ? sysMsg.content : JSON.stringify(sysMsg?.content || "");
    return makeJsonTextResponse("收到");
  };

  const prodApp = await buildApp({
    config: { ...baseConfig, nodeEnv: "production" },
    repository,
    fetchImpl,
    logger: false,
  });
  const alice = await createAuthedUser(prodApp, repository);

  // 1. Old cached frontend submits explicit cooking oil (18g) + stir-fried items carrying duplicate absorbedOilG
  const createRes = await prodApp.inject({
    method: "POST",
    url: "/api/v1/meals",
    headers: alice.headers,
    payload: {
      date: "2026-12-29",
      mealSlot: "lunch",
      title: "盒饭测试",
      oilTier: "normal",
      rinsed: false,
      items: [
        {
          name: "牛肉（炒）",
          state: "cooked_stirfried",
          weightBasis: "edible",
          grams: 100,
          porosityClass: "dense",
          absorbedOilG: 6.4,
          kcal: 219,
          proteinG: 30.4,
          carbsG: 0,
          fatG: 10.4,
        },
        {
          name: "菜苔",
          state: "cooked_stirfried",
          weightBasis: "edible",
          grams: 150,
          porosityClass: "dense",
          absorbedOilG: 6.8,
          kcal: 95,
          proteinG: 2.4,
          carbsG: 5.6,
          fatG: 7.2,
        },
        {
          name: "烹调油（估算）",
          state: "ready_to_eat",
          weightBasis: "edible",
          grams: 18,
          porosityClass: "none",
          absorbedOilG: 0,
          kcal: 162,
          proteinG: 0,
          carbsG: 0,
          fatG: 18,
          source: "ai_oil_estimate",
        },
      ],
    },
  });
  assert.equal(createRes.statusCode, 201);
  const saved = createRes.json().meal;
  const beef = saved.items.find((i) => i.name === "牛肉（炒）");
  const veg = saved.items.find((i) => i.name === "菜苔");
  assert.equal(beef.absorbedOilG, 0);
  assert.equal(beef.fatG, 4);
  assert.equal(beef.kcal, 161.4);
  assert.equal(veg.absorbedOilG, 0);
  assert.equal(veg.fatG, 0.4);
  assert.equal(veg.kcal, 33.8);
  assert.equal(saved.fatG, 22.4);

  // 2. Production agent endpoint ignores stale client date (e.g. 2020-01-01) as "今天" and keeps it only as viewingDate
  const agentRes = await prodApp.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "今天吃了啥", date: "2020-01-01", stream: false },
  });
  assert.equal(agentRes.statusCode, 200);
  assert.ok(
    !capturedSystem.includes("今日：2020-01-01"),
    "生产环境绝不能把旧缓存客户端的过期日期当今天",
  );
  assert.ok(
    capturedSystem.includes("查看历史日期 2020-01-01"),
    "过期日期应仅作为 viewingDate 提示",
  );

  await prodApp.close();
});
