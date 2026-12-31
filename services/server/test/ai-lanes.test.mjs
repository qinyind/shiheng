import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { pruneImagePartsFromMessages } from "../src/agentKernel.mjs";
import { buildApp } from "../src/app.mjs";
import { createUserAccount } from "../src/cli-create-user.mjs";
import {
  DEFAULT_AI_FAST_MAX_CONCURRENT,
  DEFAULT_AI_FAST_MAX_QUEUE,
  DEFAULT_AI_LONG_MAX_CONCURRENT,
  DEFAULT_AI_LONG_MAX_QUEUE,
  DEFAULT_AI_MAX_IMAGE_BUDGET_BYTES,
  readConfig,
} from "../src/config.mjs";
import { MemoryRepository } from "../src/repository.mjs";

const baseConfig = {
  port: 0,
  databaseURL: "",
  appOrigin: "https://meal.test",
  corsOrigin: "https://meal.test",
  trustProxy: false,
  aiBaseURL: "https://llm.test/v1",
  aiKey: "sk-lanes-test",
  aiModel: "gemini-3.7-flash-high",
  aiVisionBaseURL: "",
  aiVisionKey: "",
  aiVisionModel: "",
  amapApiKey: "",
  amapMaxQps: 2,
  amapCacheTtlHours: 24,
  aiTimeoutMs: 10_000,
  aiDailyLimit: 100,
  aiMaxConcurrent: 4,
  aiMaxQueue: 16,
  aiFastMaxConcurrent: 2,
  aiFastMaxQueue: 8,
  aiLongMaxConcurrent: 2,
  aiLongMaxQueue: 8,
  aiMaxImageBudgetBytes: 36 * 1024 * 1024,
  vapidPublicKey: "",
  vapidPrivateKey: "",
  vapidSubject: "mailto:test@meal.test",
  defaultTimezone: "Asia/Shanghai",
};

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function createAuthedUser(app, repository, username = "alice") {
  const user = await createUserAccount({ repository, username, password: "strong-password-1" });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username, password: "strong-password-1" },
  });
  assert.equal(login.statusCode, 200);
  const { token } = login.json();
  return { user, token, headers: { authorization: `Bearer ${token}` } };
}

function buildMultipartBody({ fields = {}, files = [] }) {
  const boundary = "----MealMeterLaneTestBoundary98765";
  const parts = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${String(value)}\r\n`,
      ),
    );
  }
  for (const file of files) {
    const fieldName = file.fieldName || "image";
    const filename = file.filename || "meal.jpg";
    const contentType = file.contentType || "image/jpeg";
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
      ),
    );
    parts.push(file.buffer);
    parts.push(Buffer.from("\r\n"));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function makeFakeJpeg(bytes = 4096) {
  const header = Buffer.from([
    0xff, 0xd8, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  ]);
  const eoi = Buffer.from([0xff, 0xd9]);
  const scanLen = Math.max(0, bytes - header.length - eoi.length);
  return Buffer.concat([header, Buffer.alloc(scanLen, 0x11), eoi]);
}

function makeOpenAiJsonResponse(content) {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-test",
      object: "chat.completion",
      model: "gemini-3.7-flash-high",
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function makeOpenAiToolCallResponse(toolCallId, name, argsObj) {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-tc",
      object: "chat.completion",
      model: "gemini-3.7-flash-high",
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
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function makeSseTextResponse(text) {
  const encoder = new TextEncoder();
  const chunks = [
    {
      id: "chatcmpl-sse",
      object: "chat.completion.chunk",
      model: "gemini-3.7-flash-high",
      choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
    },
    {
      id: "chatcmpl-sse",
      object: "chat.completion.chunk",
      model: "gemini-3.7-flash-high",
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    },
  ];
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

test("config 支持按快慢泳道与全局图片内存预算配置，并保留安全默认值与 compose.yaml 对齐", async () => {
  const defaults = readConfig({});
  assert.equal(defaults.aiFastMaxConcurrent, DEFAULT_AI_FAST_MAX_CONCURRENT);
  assert.equal(defaults.aiFastMaxQueue, DEFAULT_AI_FAST_MAX_QUEUE);
  assert.equal(defaults.aiLongMaxConcurrent, DEFAULT_AI_LONG_MAX_CONCURRENT);
  assert.equal(defaults.aiLongMaxQueue, DEFAULT_AI_LONG_MAX_QUEUE);
  assert.equal(defaults.aiMaxImageBudgetBytes, DEFAULT_AI_MAX_IMAGE_BUDGET_BYTES);

  const custom = readConfig({
    AI_FAST_MAX_CONCURRENT: "3",
    AI_FAST_MAX_QUEUE: "0",
    AI_LONG_MAX_CONCURRENT: "4",
    AI_LONG_MAX_QUEUE: "0",
    AI_MAX_IMAGE_BUDGET_BYTES: String(24 * 1024 * 1024),
  });
  assert.equal(custom.aiFastMaxConcurrent, 3);
  assert.equal(custom.aiFastMaxQueue, 0);
  assert.equal(custom.aiLongMaxConcurrent, 4);
  assert.equal(custom.aiLongMaxQueue, 0);
  assert.equal(custom.aiMaxImageBudgetBytes, 24 * 1024 * 1024);

  assert.throws(() => readConfig({ AI_FAST_MAX_CONCURRENT: "0" }), /AI_FAST_MAX_CONCURRENT/);
  assert.throws(() => readConfig({ AI_LONG_MAX_QUEUE: "-1" }), /AI_LONG_MAX_QUEUE/);
  assert.throws(
    () => readConfig({ AI_MAX_IMAGE_BUDGET_BYTES: "1024" }),
    /AI_MAX_IMAGE_BUDGET_BYTES/,
  );

  const compose = await readFile(new URL("../compose.yaml", import.meta.url), "utf8");
  assert.match(compose, /AI_FAST_MAX_CONCURRENT:/);
  assert.match(compose, /AI_FAST_MAX_QUEUE:/);
  assert.match(compose, /AI_LONG_MAX_CONCURRENT:/);
  assert.match(compose, /AI_LONG_MAX_QUEUE:/);
  assert.match(compose, /AI_MAX_IMAGE_BUDGET_BYTES:/);
  assert.match(compose, /mem_limit:\s*384m/);
});

test("泳道隔离：4 个饱和的 /assistant/agent 不会阻塞或导致 /parse-meal、/ocr-label、/decide 返回 503，且 /ai/status 返回聚合与分泳道指标", async () => {
  const repository = new MemoryRepository();
  const agentHold = createDeferred();
  let startedAgents = 0;
  const fourAgentsStarted = createDeferred();

  const fetchImpl = async (_url, opts) => {
    const body = JSON.parse(String(opts?.body || "{}"));
    const systemText = String(body.messages?.[0]?.content || "");
    const userText = JSON.stringify(body.messages || []);

    // Agent calls carry tool definitions
    if (Array.isArray(body.tools) && body.tools.length > 0) {
      startedAgents += 1;
      if (startedAgents === 4) fourAgentsStarted.resolve();
      await agentHold.promise;
      return makeOpenAiJsonResponse("已收到你的问题，当前节奏稳健。");
    }

    if (systemText.includes("营养成分表") || userText.includes("全麦饼干")) {
      return makeOpenAiJsonResponse(
        JSON.stringify({
          name: "全麦饼干",
          brand: "测试",
          basis: "per_100g",
          energyValue: 420,
          energyUnit: "kcal",
          proteinG: 10,
          carbsG: 62,
          fatG: 14,
          confidence: "high",
        }),
      );
    }

    if (
      systemText.includes("冰箱") ||
      systemText.includes("菜单") ||
      userText.includes("鸡胸和西兰花")
    ) {
      return makeOpenAiJsonResponse(
        JSON.stringify({
          headline: "优先选鸡胸配西兰花",
          recommendations: [
            {
              title: "香煎鸡胸配西兰花",
              estimatedKcal: 420,
              proteinG: 42,
              reason: "高蛋白低脂",
              oilNote: "少油",
            },
          ],
          avoidList: ["油炸鸡排"],
        }),
      );
    }

    return makeOpenAiJsonResponse(
      JSON.stringify({
        title: "鸡胸肉沙拉",
        confidence: "high",
        summary: "高蛋白轻食",
        ingredients: [
          {
            name: "鸡胸肉",
            state: "cooked_boiled",
            weightBasis: "edible",
            grams: 150,
            porosityClass: "none",
            kcal: 248,
            proteinG: 46.5,
            carbsG: 0,
            fatG: 5.4,
          },
        ],
      }),
    );
  };

  const app = await buildApp({
    config: {
      ...baseConfig,
      aiFastMaxConcurrent: 2,
      aiFastMaxQueue: 4,
      aiLongMaxConcurrent: 4,
      aiLongMaxQueue: 0,
    },
    repository,
    fetchImpl,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  // Saturate all 4 slots of the long-running lane
  const agentReqs = Array.from({ length: 4 }, (_, idx) =>
    app.inject({
      method: "POST",
      url: "/api/v1/assistant/agent",
      headers: alice.headers,
      payload: { message: `请帮我分析第 ${idx + 1} 天的饮食节奏`, stream: false },
    }),
  );
  await fourAgentsStarted.promise;

  // Verify /api/v1/ai/status reports both backward-compatible aggregates and per-lane stats
  const statusRes = await app.inject({
    method: "GET",
    url: "/api/v1/ai/status",
    headers: alice.headers,
  });
  assert.equal(statusRes.statusCode, 200);
  const status = statusRes.json();
  assert.equal(status.activeRequests, 4);
  assert.equal(status.queuedRequests, 0);
  assert.equal(status.maxConcurrent, 6);
  assert.equal(status.lanes.long.activeRequests, 4);
  assert.equal(status.lanes.long.queuedRequests, 0);
  assert.equal(status.lanes.long.maxConcurrent, 4);
  assert.equal(status.lanes.fast.activeRequests, 0);
  assert.equal(status.lanes.fast.queuedRequests, 0);
  assert.equal(status.lanes.fast.maxConcurrent, 2);

  // A 5th agent request gets 503 because long lane is saturated (maxQueue=0)
  const fifthAgent = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "第五个并发 agent 请求", stream: false },
  });
  assert.equal(fifthAgent.statusCode, 503);

  // Meanwhile all 3 fast routes complete with HTTP 200 and zero 503 errors!
  const [parseRes, ocrRes, decideRes] = await Promise.all([
    app.inject({
      method: "POST",
      url: "/api/v1/assistant/parse-meal",
      headers: alice.headers,
      payload: { description: "150g水煮鸡胸肉沙拉" },
    }),
    app.inject({
      method: "POST",
      url: "/api/v1/assistant/ocr-label",
      headers: alice.headers,
      payload: { rawText: "全麦饼干 每100g 能量420kcal 蛋白质10g 脂肪14g 碳水62g" },
    }),
    app.inject({
      method: "POST",
      url: "/api/v1/assistant/decide",
      headers: alice.headers,
      payload: { mode: "fridge", prompt: "冰箱里有鸡胸和西兰花，怎么吃？" },
    }),
  ]);
  assert.equal(parseRes.statusCode, 200);
  assert.equal(ocrRes.statusCode, 200);
  assert.equal(decideRes.statusCode, 200);

  agentHold.resolve();
  const agentResults = await Promise.all(agentReqs);
  for (const res of agentResults) {
    assert.equal(res.statusCode, 200);
  }
  await app.close();
});

test("队列满时 multipart 图片上传在读取文件流之前即返回 503（不调用 request.parts / part.toBuffer）", async () => {
  const repository = new MemoryRepository();
  const holdLong = createDeferred();
  const longStarted = createDeferred();
  const holdFast = createDeferred();
  const fastStarted = createDeferred();

  const fetchImpl = async (_url, opts) => {
    const body = JSON.parse(String(opts?.body || "{}"));
    if (Array.isArray(body.tools) && body.tools.length > 0) {
      longStarted.resolve();
      await holdLong.promise;
      return makeOpenAiJsonResponse("完成");
    }
    fastStarted.resolve();
    await holdFast.promise;
    return makeOpenAiJsonResponse(
      JSON.stringify({
        title: "苹果",
        confidence: "high",
        summary: "OK",
        ingredients: [
          {
            name: "苹果",
            state: "raw",
            weightBasis: "edible",
            grams: 150,
            porosityClass: "none",
            kcal: 78,
            proteinG: 0.4,
            carbsG: 20.7,
            fatG: 0.3,
          },
        ],
      }),
    );
  };

  const app = await buildApp({
    config: {
      ...baseConfig,
      aiFastMaxConcurrent: 1,
      aiFastMaxQueue: 0,
      aiLongMaxConcurrent: 1,
      aiLongMaxQueue: 0,
    },
    repository,
    fetchImpl,
    logger: false,
  });

  // Spy on request.parts() and part.toBuffer() for rejected requests
  let spyActive = false;
  let partsInvocations = 0;
  let toBufferInvocations = 0;
  app.addHook("onRequest", async (request) => {
    if (!spyActive) return;
    const origParts = request.parts.bind(request);
    request.parts = (...args) => {
      partsInvocations += 1;
      const iter = origParts(...args);
      return (async function* () {
        for await (const part of iter) {
          if (part.type === "file" && typeof part.toBuffer === "function") {
            const origToBuffer = part.toBuffer.bind(part);
            part.toBuffer = (...bufArgs) => {
              toBufferInvocations += 1;
              return origToBuffer(...bufArgs);
            };
          }
          yield part;
        }
      })();
    };
  });

  const alice = await createAuthedUser(app, repository);

  // 1) Saturate long lane with an active agent turn
  const activeAgent = app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "占位长任务", stream: false },
  });
  await longStarted.promise;

  // Send multipart image to saturated /assistant/agent
  spyActive = true;
  const mpAgent = buildMultipartBody({
    fields: { message: "帮我看看这张图", stream: "false" },
    files: [
      {
        fieldName: "images",
        filename: "dish.jpg",
        contentType: "image/jpeg",
        buffer: makeFakeJpeg(64 * 1024),
      },
    ],
  });
  const rejectedAgent = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: { ...alice.headers, "content-type": mpAgent.contentType },
    payload: mpAgent.body,
  });
  assert.equal(rejectedAgent.statusCode, 503);
  assert.equal(partsInvocations, 0, "QUEUE_FULL 时不应读取 multipart parts");
  assert.equal(toBufferInvocations, 0, "QUEUE_FULL 时不应调用 part.toBuffer()");

  // 2) Saturate fast lane and verify multipart /parse-meal also rejects before buffering
  spyActive = false;
  const activeFast = app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: alice.headers,
    payload: { description: "占位快任务" },
  });
  await fastStarted.promise;

  spyActive = true;
  const mpFast = buildMultipartBody({
    fields: { description: "一碗牛肉面" },
    files: [
      {
        fieldName: "image",
        filename: "noodle.jpg",
        contentType: "image/jpeg",
        buffer: makeFakeJpeg(64 * 1024),
      },
    ],
  });
  const rejectedFast = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: { ...alice.headers, "content-type": mpFast.contentType },
    payload: mpFast.body,
  });
  assert.equal(rejectedFast.statusCode, 503);
  assert.equal(partsInvocations, 0);
  assert.equal(toBufferInvocations, 0);

  const statusAfterRejects = await app.inject({
    method: "GET",
    url: "/api/v1/ai/status",
    headers: alice.headers,
  });
  assert.equal(statusAfterRejects.json().imageBudget.activeBytes, 0);

  holdLong.resolve();
  holdFast.resolve();
  const [resLong, resFast] = await Promise.all([activeAgent, activeFast]);
  assert.equal(resLong.statusCode, 200);
  assert.equal(resFast.statusCode, 200);
  await app.close();
});

test("排队等待中的 multipart 请求不占用图片内存预算，且客户端断连时立即清理排队项", async () => {
  const repository = new MemoryRepository();
  const holdActive = createDeferred();
  const activeStarted = createDeferred();

  const fetchImpl = async () => {
    activeStarted.resolve();
    await holdActive.promise;
    return makeOpenAiJsonResponse("已处理完毕");
  };

  const app = await buildApp({
    config: {
      ...baseConfig,
      aiLongMaxConcurrent: 1,
      aiLongMaxQueue: 2,
    },
    repository,
    fetchImpl,
    logger: false,
  });

  await createUserAccount({ repository, username: "alice", password: "strong-password-1" });
  const baseURL = await app.listen({ host: "127.0.0.1", port: 0 });

  try {
    const loginRes = await fetch(`${baseURL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "alice", password: "strong-password-1" }),
    });
    const { token } = await loginRes.json();
    const authHeaders = { authorization: `Bearer ${token}` };

    // 1) Start 1 active text-only agent turn (0 image bytes)
    const activeReq = fetch(`${baseURL}/api/v1/assistant/agent`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({ message: "第一个长请求", stream: false }),
    });
    await activeStarted.promise;

    // 2) Enqueue a 2nd multipart image request on long lane with an AbortController
    const mp = buildMultipartBody({
      fields: { message: "排队中的图片请求", stream: "false" },
      files: [
        {
          fieldName: "images",
          filename: "queued.jpg",
          contentType: "image/jpeg",
          buffer: makeFakeJpeg(4 * 1024),
        },
      ],
    });
    const ac = new AbortController();
    const queuedReq = fetch(`${baseURL}/api/v1/assistant/agent`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": mp.contentType },
      body: mp.body,
      signal: ac.signal,
    }).catch((err) => err);

    // Wait until the 2nd request is queued in longAiQueue
    let queuedStatus = null;
    for (let i = 0; i < 40; i += 1) {
      const sRes = await fetch(`${baseURL}/api/v1/ai/status`, { headers: authHeaders });
      queuedStatus = await sRes.json();
      if (queuedStatus.lanes.long.queuedRequests === 1) break;
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(queuedStatus.lanes.long.activeRequests, 1);
    assert.equal(queuedStatus.lanes.long.queuedRequests, 1);
    assert.equal(
      queuedStatus.imageBudget.activeBytes,
      0,
      "排队中的 multipart 请求不应将图片读入内存预算",
    );

    // 3) Abort the queued client and verify waiter is removed without reading image bytes
    ac.abort();
    const abortErr = await queuedReq;
    assert.equal(abortErr.name, "AbortError");

    let afterAbort = null;
    for (let i = 0; i < 40; i += 1) {
      const sRes = await fetch(`${baseURL}/api/v1/ai/status`, { headers: authHeaders });
      afterAbort = await sRes.json();
      if (afterAbort.lanes.long.queuedRequests === 0) break;
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(afterAbort.lanes.long.queuedRequests, 0);
    assert.equal(afterAbort.lanes.long.activeRequests, 1);
    assert.equal(afterAbort.imageBudget.activeBytes, 0);

    // 4) Enqueue a large 200 KiB multipart request and verify it holds 0 image budget bytes while queued
    const largeMp = buildMultipartBody({
      fields: { message: "排队中的大图请求", stream: "false" },
      files: [
        {
          fieldName: "images",
          filename: "large.jpg",
          contentType: "image/jpeg",
          buffer: makeFakeJpeg(200 * 1024),
        },
      ],
    });
    const largeQueuedReq = fetch(`${baseURL}/api/v1/assistant/agent`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": largeMp.contentType },
      body: largeMp.body,
    });
    let largeQueuedStatus = null;
    for (let i = 0; i < 40; i += 1) {
      const sRes = await fetch(`${baseURL}/api/v1/ai/status`, { headers: authHeaders });
      largeQueuedStatus = await sRes.json();
      if (largeQueuedStatus.lanes.long.queuedRequests === 1) break;
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(largeQueuedStatus.lanes.long.queuedRequests, 1);
    assert.equal(
      largeQueuedStatus.imageBudget.activeBytes,
      0,
      "排队中的 200 KiB 大图在获取槽位前不应缓冲",
    );

    // 5) Release active request and verify both active and queued requests complete cleanly
    holdActive.resolve();
    const [activeRes, largeRes] = await Promise.all([activeReq, largeQueuedReq]);
    assert.equal(activeRes.status, 200);
    assert.equal(largeRes.status, 200);
    const finalStatus = await (
      await fetch(`${baseURL}/api/v1/ai/status`, { headers: authHeaders })
    ).json();
    assert.equal(finalStatus.imageBudget.activeBytes, 0);
  } finally {
    holdActive.resolve();
    await app.close();
  }
});

test("全局活跃图片字节预算：超出内存上限的并发图片上传返回 503 且完成后归零", async () => {
  const repository = new MemoryRepository();
  const holdFirst = createDeferred();
  const firstStarted = createDeferred();

  const fetchImpl = async () => {
    firstStarted.resolve();
    await holdFirst.promise;
    return makeOpenAiJsonResponse("识别完成");
  };

  const app = await buildApp({
    config: {
      ...baseConfig,
      aiFastMaxConcurrent: 2,
      aiFastMaxQueue: 2,
      aiLongMaxConcurrent: 2,
      aiLongMaxQueue: 2,
      aiMaxImageBudgetBytes: 512 * 1024, // 512 KiB ceiling
    },
    repository,
    fetchImpl,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  const mp1 = buildMultipartBody({
    fields: { message: "第一张图", stream: "false" },
    files: [
      {
        fieldName: "images",
        filename: "a.jpg",
        contentType: "image/jpeg",
        buffer: makeFakeJpeg(400 * 1024),
      },
    ],
  });
  const req1 = app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: { ...alice.headers, "content-type": mp1.contentType },
    payload: mp1.body,
  });
  await firstStarted.promise;

  const midStatus = (
    await app.inject({ method: "GET", url: "/api/v1/ai/status", headers: alice.headers })
  ).json();
  assert.equal(midStatus.imageBudget.activeBytes, 400 * 1024);

  // 2nd concurrent upload of 300 KiB exceeds 512 KiB global budget -> 503
  const mp2 = buildMultipartBody({
    fields: { message: "第二张超预算图", stream: "false" },
    files: [
      {
        fieldName: "images",
        filename: "b.jpg",
        contentType: "image/jpeg",
        buffer: makeFakeJpeg(300 * 1024),
      },
    ],
  });
  const req2 = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: { ...alice.headers, "content-type": mp2.contentType },
    payload: mp2.body,
  });
  assert.equal(req2.statusCode, 503);

  // Active budget remains intact at 400 KiB
  const afterReject = (
    await app.inject({ method: "GET", url: "/api/v1/ai/status", headers: alice.headers })
  ).json();
  assert.equal(afterReject.imageBudget.activeBytes, 400 * 1024);

  holdFirst.resolve();
  const res1 = await req1;
  assert.equal(res1.statusCode, 200);

  const finalStatus = (
    await app.inject({ method: "GET", url: "/api/v1/ai/status", headers: alice.headers })
  ).json();
  assert.equal(finalStatus.imageBudget.activeBytes, 0);
  await app.close();
});

test("/api/v1/assistant/agent 在 AI 执行完成后、最终 saveConversationTurn 写库前即释放泳道槽位（非流式与 SSE 流式）", async () => {
  for (const wantsStream of [false, true]) {
    const repository = new MemoryRepository();
    const origSave = repository.saveConversationTurn.bind(repository);
    const assistantSaveReached = createDeferred();
    const allowAssistantSave = createDeferred();

    repository.saveConversationTurn = async (userID, payload) => {
      if (payload.role === "assistant") {
        assistantSaveReached.resolve();
        await allowAssistantSave.promise;
      }
      return origSave(userID, payload);
    };

    const fetchImpl = async () =>
      wantsStream ? makeSseTextResponse("已完成分析") : makeOpenAiJsonResponse("已完成分析");

    const app = await buildApp({
      config: { ...baseConfig, aiLongMaxConcurrent: 1, aiLongMaxQueue: 0 },
      repository,
      fetchImpl,
      logger: false,
    });
    const alice = await createAuthedUser(app, repository);

    const agentReq = app.inject({
      method: "POST",
      url: "/api/v1/assistant/agent",
      headers: alice.headers,
      payload: { message: "今天表现如何？", stream: wantsStream },
    });

    await assistantSaveReached.promise;

    // Slot MUST already be released while final saveConversationTurn is pending!
    const status = (
      await app.inject({ method: "GET", url: "/api/v1/ai/status", headers: alice.headers })
    ).json();
    assert.equal(
      status.lanes.long.activeRequests,
      0,
      `stream=${wantsStream}: 写库前应已释放 long 泳道槽位`,
    );

    allowAssistantSave.resolve();
    const res = await agentReq;
    assert.equal(res.statusCode, 200);
    await app.close();
  }
});

test("agentKernel 多步工具调用在首步后裁剪原始图片 Buffer，且 toolChoice='required' 重试不重传图片", async () => {
  // 1) Unit test pruneImagePartsFromMessages
  const rawBuf = makeFakeJpeg(1024);
  const pruned = pruneImagePartsFromMessages([
    {
      role: "user",
      content: [
        { type: "text", text: "帮我看看这张图" },
        { type: "image", image: rawBuf, mediaType: "image/jpeg" },
      ],
    },
  ]);
  assert.equal(pruned.length, 1);
  assert.equal(
    pruned[0].content.some((p) => p.type === "image"),
    false,
  );
  assert.equal(
    pruned[0].content.some((p) => p.type === "text" && p.text.includes("帮我看看这张图")),
    true,
  );

  // 2) End-to-end multi-step agent turn with image: step 1 includes image_url, step 2 drops it
  const repository = new MemoryRepository();
  const capturedBodies = [];
  let stepCall = 0;

  const fetchMultiStep = async (_url, opts) => {
    const parsed = JSON.parse(String(opts?.body || "{}"));
    capturedBodies.push(parsed);
    stepCall += 1;
    if (stepCall === 1) {
      return makeOpenAiToolCallResponse("call_ctx_1", "query_user_context", { scope: "today" });
    }
    return makeOpenAiJsonResponse("已结合今日余量完成分析。");
  };

  const app1 = await buildApp({
    config: baseConfig,
    repository,
    fetchImpl: fetchMultiStep,
    logger: false,
  });
  const alice1 = await createAuthedUser(app1, repository);

  const mp1 = buildMultipartBody({
    fields: { message: "看看这顿饭和今日余量", stream: "false" },
    files: [
      {
        fieldName: "images",
        filename: "meal.jpg",
        contentType: "image/jpeg",
        buffer: makeFakeJpeg(8192),
      },
    ],
  });
  const multiRes = await app1.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: { ...alice1.headers, "content-type": mp1.contentType },
    payload: mp1.body,
  });
  assert.equal(multiRes.statusCode, 200);
  assert.equal(capturedBodies.length, 2);
  assert.equal(JSON.stringify(capturedBodies[0]).includes("image_url"), true, "首步请求应包含图片");
  assert.equal(
    JSON.stringify(capturedBodies[1]).includes("image_url"),
    false,
    "第二步请求必须裁剪原始图片",
  );
  await app1.close();

  // 3) End-to-end toolChoice='required' fallback retry with image: retry payload omits image_url
  const retryBodies = [];
  let retryStep = 0;
  const fetchRetry = async (_url, opts) => {
    const parsed = JSON.parse(String(opts?.body || "{}"));
    retryBodies.push(parsed);
    retryStep += 1;
    if (retryStep === 1) {
      // Hallucinates card claim with zero tool calls -> triggers toolChoice: "required" retry
      return makeOpenAiJsonResponse("已为你生成预览卡，核对确认后即可生效。");
    }
    return makeOpenAiToolCallResponse("call_retry_1", "preview_weight_log", { weightKg: 70.5 });
  };

  const repo2 = new MemoryRepository();
  const app2 = await buildApp({
    config: baseConfig,
    repository: repo2,
    fetchImpl: fetchRetry,
    logger: false,
  });
  const alice2 = await createAuthedUser(app2, repo2);

  const mp2 = buildMultipartBody({
    fields: { message: "今早体重 70.5kg，顺便看图", stream: "false" },
    files: [
      {
        fieldName: "images",
        filename: "scale.jpg",
        contentType: "image/jpeg",
        buffer: makeFakeJpeg(8192),
      },
    ],
  });
  const retryRes = await app2.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: { ...alice2.headers, "content-type": mp2.contentType },
    payload: mp2.body,
  });
  assert.equal(retryRes.statusCode, 200);
  assert.equal(retryBodies.length, 2);
  assert.equal(JSON.stringify(retryBodies[0]).includes("image_url"), true, "首步请求应包含图片");
  assert.equal(retryBodies[1].tool_choice, "required");
  assert.equal(
    JSON.stringify(retryBodies[1]).includes("image_url"),
    false,
    "toolChoice='required' 重试不得重传图片",
  );
  await app2.close();
});
