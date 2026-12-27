import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.mjs";
import { MemoryRepository } from "../src/repository.mjs";
import { hashPassword } from "../src/security.mjs";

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
      choices: [{
        index: 0,
        delta: {
          role: "assistant",
          tool_calls: [{
            index: 0,
            id: toolCallId,
            type: "function",
            function: { name, arguments: JSON.stringify(argsObj) },
          }],
        },
        finish_reason: null,
      }],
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
      choices: [{
        index: 0,
        message: { role: "assistant", content: text },
        finish_reason: "stop",
      }],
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
      choices: [{
        index: 0,
        message: {
          role: "assistant",
          content: null,
          tool_calls: [{
            id: toolCallId,
            type: "function",
            function: { name, arguments: JSON.stringify(argsObj) },
          }],
        },
        finish_reason: "tool_calls",
      }],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

async function createAuthedUser(app, repository, username = "alice") {
  const passwordHash = await hashPassword("Pass123456!");
  const user = await repository.createUser({ username, passwordHash, displayName: username });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username, password: "Pass123456!" },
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
  assert.equal((await repository.listMealsInRange(alice.user.id, "2020-01-01", "2030-01-01")).length, 0);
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
            { name: "熟鸡胸肉", state: "cooked_boiled", weightBasis: "edible", grams: 180, porosityClass: "dense", kcal: 282, proteinG: 55.8, carbsG: 0.9, fatG: 5.8 },
            { name: "熟米饭", state: "cooked_steamed", weightBasis: "edible", grams: 160, porosityClass: "none", kcal: 186, proteinG: 4.2, carbsG: 41.4, fatG: 0.5 },
          ],
        }),
      );
    }
    return makeSseResponse(makeTextChunks("已为你生成午餐预览卡，核对克重和油度后点确认即可记入。"));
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
  assert.equal((await repository.listMealsInRange(alice.user.id, "2020-01-01", "2030-01-01")).length, 0);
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
          { planDate: "2026-12-21", dayType: "training", eventType: "normal", bufferKcal: 0, note: "上肢力训" },
          { planDate: "2026-12-25", dayType: "training", eventType: "feast", bufferKcal: 600, note: "团队聚餐" },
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
    payload: { sex: "male", age: 28, heightCm: 180, weightKg: 72, activityLevel: "moderate", goal: "maintain" },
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
  assert.ok(friChange.after.bufferKcal <= 350, `应按 IOC 红线封顶 <= 350 kcal，实际 ${friChange.after.bufferKcal}`);
  assert.ok(json.card.payload.warnings.length >= 1, "应附带安全封顶提示");
  // Strict red line: ZERO direct writes to weekly_schedules
  assert.equal((await repository.listWeeklySchedules(alice.user.id, "2026-12-21", "2026-12-27")).length, 0);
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
        return makeJsonToolCallResponse("call_ctx_1", "query_user_context", { scope: "saved_places" });
      }
      const toolMsg = reqBody.messages.find((m) => m.role === "tool");
      const contentStr = typeof toolMsg.content === "string" ? toolMsg.content : JSON.stringify(toolMsg.content);
      assert.match(contentStr, /Alice常去潮汕牛肉/);
      assert.doesNotMatch(contentStr, /Bob私密餐厅/);
      return makeJsonTextResponse("你常去的「Alice常去潮汕牛肉」最适合今晚补蛋白。");
    },
    logger: false,
  });

  const alice = await createAuthedUser(aliceApp, repository, "alice");
  const bob = await createAuthedUser(aliceApp, repository, "bob");
  await repository.upsertSavedPlace(alice.user.id, { poiId: "POI_ALICE", name: "Alice常去潮汕牛肉", category: "火锅", avgCostCny: 72 });
  await repository.upsertSavedPlace(bob.user.id, { poiId: "POI_BOB", name: "Bob私密餐厅", category: "日料", avgCostCny: 120 });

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
        choices: [{
          message: {
            content: JSON.stringify({
              title: "非食物咨询",
              confidence: "low",
              summary: "未包含具体食材",
              ingredients: [],
            }),
          },
        }],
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

  await repository.saveConversationTurn(alice.user.id, { role: "user", mode: "agent", content: "Alice 午餐吃了什么" });
  await repository.saveConversationTurn(alice.user.id, { role: "assistant", mode: "agent", content: "Alice 回答" });
  await repository.saveConversationTurn(bob.user.id, { role: "user", mode: "agent", content: "Bob 私密提问" });

  const aliceGet = await app.inject({ method: "GET", url: "/api/v1/assistant/history?limit=10", headers: alice.headers });
  assert.equal(aliceGet.statusCode, 200);
  assert.equal(aliceGet.json().messages.length, 2);
  assert.equal(aliceGet.json().messages[0].content, "Alice 午餐吃了什么");

  const delRes = await app.inject({ method: "DELETE", url: "/api/v1/assistant/history", headers: alice.headers });
  assert.equal(delRes.statusCode, 200);
  assert.equal(delRes.json().ok, true);
  assert.equal(delRes.json().deleted, 2);

  const aliceAfter = await app.inject({ method: "GET", url: "/api/v1/assistant/history", headers: alice.headers });
  assert.equal(aliceAfter.json().messages.length, 0);

  const bobAfter = await app.inject({ method: "GET", url: "/api/v1/assistant/history", headers: bob.headers });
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
  assert.equal(body.webhookConnected, false);
  await app.close();
});

test("agentKernel 系统提示包含准确中文星期日期对照（2026-12-25 为周五）", async () => {
  const repository = new MemoryRepository();
  let capturedSystem = "";
  const fetchImpl = async (_url, opts) => {
    const reqBody = JSON.parse(opts.body);
    const sysMsg = reqBody.messages.find((m) => m.role === "system");
    capturedSystem = typeof sysMsg?.content === "string" ? sysMsg.content : JSON.stringify(sysMsg?.content || "");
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
      const sysText = typeof sysMsg?.content === "string" ? sysMsg.content : JSON.stringify(sysMsg?.content || "");
      assert.match(sysText, /下周 7 天现状/);
      assert.match(sysText, /2026-12-28（周一）/);
      assert.match(sysText, /2027-01-03（周日）/);
      return makeJsonToolCallResponse("call_next_wk", "preview_weekly_plan", {
        summary: "已规划下周力训、出差与周末外出",
        changes: [
          { planDate: "2026-12-28", dayType: "training", eventType: "normal", bufferKcal: 0, note: "力量训练" },
          { planDate: "2026-12-29", dayType: "rest", eventType: "travel", bufferKcal: 0, note: "出差" },
          { planDate: "2026-12-30", dayType: "rest", eventType: "travel", bufferKcal: 0, note: "出差" },
          { planDate: "2026-12-31", dayType: "training", eventType: "normal", bufferKcal: 0, note: "力量训练" },
          { planDate: "2027-01-02", dayType: "rest", eventType: "feast", bufferKcal: 300, note: "出去玩" },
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
  assert.equal((await repository.listWeeklySchedules(alice.user.id, "2026-12-28", "2027-01-03")).length, 0);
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
          { planDate: "2029-05-01", dayType: "training", eventType: "normal", bufferKcal: 0, note: "无效日期" },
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
      items: [{ name: "鸡胸肉", grams: 150, state: "cooked_boiled", kcal: 240, proteinG: 45, carbsG: 0, fatG: 5 }],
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
      items: [{ name: "牛肉", grams: 120, state: "cooked_boiled", kcal: 220, proteinG: 30, carbsG: 0, fatG: 10 }],
    },
  });
  assert.equal(thumbRes.statusCode, 201);
  assert.equal(thumbRes.json().meal.photoUrl, thumb);
  await app.close();
});
