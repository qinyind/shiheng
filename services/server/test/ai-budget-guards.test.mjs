import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { buildApp } from "../src/app.mjs";
import { MemoryRepository, PostgresRepository, getUtcQuotaDate } from "../src/repository.mjs";
import { hashPassword } from "../src/security.mjs";
import { resolveAgentMaxOutputTokens } from "../src/agentKernel.mjs";
import {
  DEFAULT_AI_AGENT_DEEP_THINK_MAX_OUTPUT_TOKENS,
  DEFAULT_AI_AGENT_MAX_OUTPUT_TOKENS,
  DEFAULT_AI_AGENT_RETRY_MAX_OUTPUT_TOKENS,
  MAX_AUDIO_UPLOAD_BYTES,
  MAX_COMPRESSED_AUDIO_UPLOAD_BYTES,
  readConfig,
} from "../src/config.mjs";
import { getMaxAudioBytesForMime, inspectAudioBuffer } from "../src/audioParser.mjs";

const baseConfig = {
  port: 0,
  databaseURL: "",
  appOrigin: "https://meal.test",
  corsOrigin: "https://meal.test",
  trustProxy: false,
  aiBaseURL: "https://llm.test/v1",
  aiKey: "sk-budget-test",
  aiModel: "deepseek-chat",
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
  aiAgentMaxOutputTokens: DEFAULT_AI_AGENT_MAX_OUTPUT_TOKENS,
  aiAgentDeepThinkMaxOutputTokens: DEFAULT_AI_AGENT_DEEP_THINK_MAX_OUTPUT_TOKENS,
  aiAgentRetryMaxOutputTokens: DEFAULT_AI_AGENT_RETRY_MAX_OUTPUT_TOKENS,
  vapidPublicKey: "",
  vapidPrivateKey: "",
  vapidSubject: "mailto:test@meal.test",
  defaultTimezone: "Asia/Shanghai",
};

async function createAuthedUser(app, repository, username = "alice") {
  const passwordHash = await hashPassword("Pass123456!");
  const user = await repository.createUser({
    username,
    displayName: username,
    passwordHash,
    timezone: "Asia/Shanghai",
  });
  const loginRes = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username, password: "Pass123456!", deviceName: "Test Phone" },
  });
  assert.equal(loginRes.statusCode, 200);
  const { token } = loginRes.json();
  return { user, headers: { authorization: `Bearer ${token}` } };
}

function buildMultipartPayload({ fields = {}, file = null, files = [] }) {
  const boundary = `----MealMeterBudget${Math.random().toString(16).slice(2)}`;
  const chunks = [];
  const fieldEntries = Array.isArray(fields) ? fields : Object.entries(fields);
  for (const [k, v] of fieldEntries) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
        "utf8",
      ),
    );
  }
  const allFiles = file ? [file, ...files] : files;
  for (const item of allFiles) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${item.field || "audio"}"; filename="${item.filename || "voice.wav"}"\r\nContent-Type: ${item.mime || "audio/wav"}\r\n\r\n`,
        "utf8",
      ),
    );
    chunks.push(item.buffer);
    chunks.push(Buffer.from("\r\n", "utf8"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
  return {
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat(chunks),
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeJsonTextResponse(text) {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-text",
      object: "chat.completion",
      model: "deepseek-chat",
      choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function makeJsonToolCallResponse(toolCallId, name, argsObj) {
  return new Response(
    JSON.stringify({
      id: `chatcmpl-tc-${toolCallId}`,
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

function makeWeeklyRecipeAiResponse() {
  return makeJsonTextResponse(
    JSON.stringify({
      title: "高蛋白减脂周食谱",
      summary: "已按排班生成 5 天食谱",
      estimatedCostCny: 280,
      days: [
        {
          planDate: "2026-05-04",
          dayType: "training",
          eventType: "normal",
          targetKcal: 2000,
          targetProteinG: 140,
          meals: [
            {
              mealSlot: "lunch",
              dishName: "香煎鸡胸肉配米饭",
              estimatedKcal: 620,
              proteinG: 50,
              carbsG: 65,
              fatG: 14,
              prepMinutes: 15,
              ingredients: [
                { name: "鸡胸肉", rawGrams: 180, ediblePct: 1, category: "meat_egg" },
                { name: "大米", rawGrams: 80, ediblePct: 1, category: "staple" },
              ],
            },
          ],
        },
      ],
    }),
  );
}

function buildWavBuffer(
  durationSec,
  { sampleRate = 16000, channels = 1, bitsPerSample = 16, payloadBytes = null } = {},
) {
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const dataSize = Math.round(durationSec * byteRate);
  const actualPayload = payloadBytes ?? Math.min(dataSize, 4096);
  const buf = Buffer.alloc(44 + actualPayload, 0);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(channels * (bitsPerSample / 8), 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

function buildOggOpusBuffer(durationSec, { preSkip = 312 } = {}) {
  const headPayload = Buffer.alloc(19);
  headPayload.write("OpusHead", 0, "ascii");
  headPayload[8] = 1; // version
  headPayload[9] = 1; // channels
  headPayload.writeUInt16LE(preSkip, 10);
  headPayload.writeUInt32LE(48_000, 12);

  const page1 = Buffer.alloc(27 + 1 + headPayload.length);
  page1.write("OggS", 0, "ascii");
  page1[4] = 0;
  page1[5] = 0x02; // BOS
  page1.writeBigInt64LE(0n, 6);
  page1.writeUInt32LE(1, 14);
  page1.writeUInt32LE(0, 18);
  page1[26] = 1;
  page1[27] = headPayload.length;
  headPayload.copy(page1, 28);

  const granule = BigInt(Math.round(durationSec * 48_000) + preSkip);
  const page2 = Buffer.alloc(27 + 1 + 4);
  page2.write("OggS", 0, "ascii");
  page2[4] = 0;
  page2[5] = 0x04; // EOS
  page2.writeBigInt64LE(granule, 6);
  page2.writeUInt32LE(1, 14);
  page2.writeUInt32LE(1, 18);
  page2[26] = 1;
  page2[27] = 4;
  return Buffer.concat([page1, page2]);
}

function buildMp4Buffer(durationSec, { timescale = 1000, version = 0 } = {}) {
  const ftyp = Buffer.alloc(20);
  ftyp.writeUInt32BE(20, 0);
  ftyp.write("ftyp", 4, "ascii");
  ftyp.write("M4A ", 8, "ascii");
  ftyp.write("isom", 16, "ascii");

  let mvhd;
  if (version === 1) {
    mvhd = Buffer.alloc(40);
    mvhd.writeUInt32BE(40, 0);
    mvhd.write("mvhd", 4, "ascii");
    mvhd[8] = 1;
    mvhd.writeUInt32BE(timescale, 28);
    mvhd.writeBigUInt64BE(BigInt(Math.round(durationSec * timescale)), 32);
  } else {
    mvhd = Buffer.alloc(28);
    mvhd.writeUInt32BE(28, 0);
    mvhd.write("mvhd", 4, "ascii");
    mvhd[8] = 0;
    mvhd.writeUInt32BE(timescale, 20);
    mvhd.writeUInt32BE(Math.round(durationSec * timescale), 24);
  }

  const moov = Buffer.alloc(8 + mvhd.length);
  moov.writeUInt32BE(moov.length, 0);
  moov.write("moov", 4, "ascii");
  mvhd.copy(moov, 8);
  return Buffer.concat([ftyp, moov]);
}

function buildWebmBuffer(durationSec, { clusterOnly = false } = {}) {
  const ebml = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01]);
  if (clusterOnly) {
    const ms = Math.round(durationSec * 1000);
    const tsBuf = Buffer.alloc(4);
    tsBuf.writeUInt32BE(ms, 0);
    const tsElem = Buffer.concat([Buffer.from([0xe7, 0x84]), tsBuf]);
    const simpleBlock = Buffer.from([0xa3, 0x85, 0x81, 0x00, 0x00, 0x80, 0x00]);
    const clusterPayload = Buffer.concat([tsElem, simpleBlock]);
    const cluster = Buffer.concat([
      Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x80 | clusterPayload.length]),
      clusterPayload,
    ]);
    const segment = Buffer.concat([
      Buffer.from([0x18, 0x53, 0x80, 0x67, 0x80 | cluster.length]),
      cluster,
    ]);
    return Buffer.concat([ebml, segment]);
  }
  const durVal = Buffer.alloc(8);
  durVal.writeDoubleBE(durationSec * 1000, 0);
  const tsScale = Buffer.from([0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40]);
  const durElem = Buffer.concat([Buffer.from([0x44, 0x89, 0x88]), durVal]);
  const infoPayload = Buffer.concat([tsScale, durElem]);
  const info = Buffer.concat([
    Buffer.from([0x15, 0x49, 0xa9, 0x66, 0x80 | infoPayload.length]),
    infoPayload,
  ]);
  const segment = Buffer.concat([Buffer.from([0x18, 0x53, 0x80, 0x67, 0x80 | info.length]), info]);
  return Buffer.concat([ebml, segment]);
}

function buildMp3Buffer(durationSec, { withId3 = false, useXing = true } = {}) {
  // MPEG1 Layer III, 128 kbps, 44100 Hz, mono => 417 bytes/frame, 1152 samples/frame
  const frameSize = 417;
  const totalFrames = Math.max(1, Math.round((durationSec * 44_100) / 1152));
  const frameHeader = Buffer.from([0xff, 0xfb, 0x90, 0xc4]);

  const chunks = [];
  if (withId3) {
    const id3 = Buffer.alloc(10);
    id3.write("ID3", 0, "ascii");
    id3[3] = 3;
    chunks.push(id3);
  }

  if (useXing) {
    const frame = Buffer.alloc(frameSize, 0);
    frameHeader.copy(frame, 0);
    // MPEG1 mono side info = 17 bytes -> Xing at offset 21
    frame.write("Xing", 21, "ascii");
    frame.writeUInt32BE(0x01, 25); // frames flag
    frame.writeUInt32BE(totalFrames, 29);
    chunks.push(frame);
  } else {
    for (let i = 0; i < totalFrames; i += 1) {
      const frame = Buffer.alloc(frameSize, 0);
      frameHeader.copy(frame, 0);
      chunks.push(frame);
    }
  }
  return Buffer.concat(chunks);
}

test("config & agentKernel: 校验 maxOutputTokens 默认值、环境变量覆盖，并在标准 / deepThink / 纠偏重试请求中显式透传", async () => {
  const defaultCfg = readConfig({});
  assert.equal(defaultCfg.aiAgentMaxOutputTokens, 2048);
  assert.equal(defaultCfg.aiAgentDeepThinkMaxOutputTokens, 4096);
  assert.equal(defaultCfg.aiAgentRetryMaxOutputTokens, 1024);

  const customCfg = readConfig({
    AI_AGENT_MAX_OUTPUT_TOKENS: "1536",
    AI_AGENT_DEEP_THINK_MAX_OUTPUT_TOKENS: "3072",
    AI_AGENT_RETRY_MAX_OUTPUT_TOKENS: "768",
  });
  assert.equal(customCfg.aiAgentMaxOutputTokens, 1536);
  assert.equal(customCfg.aiAgentDeepThinkMaxOutputTokens, 3072);
  assert.equal(customCfg.aiAgentRetryMaxOutputTokens, 768);
  assert.throws(
    () => readConfig({ AI_AGENT_MAX_OUTPUT_TOKENS: "32" }),
    /AI_AGENT_MAX_OUTPUT_TOKENS/,
  );

  assert.deepEqual(resolveAgentMaxOutputTokens({ deepThink: false }), {
    stepMaxOutputTokens: 2048,
    retryMaxOutputTokens: 1024,
  });
  assert.deepEqual(resolveAgentMaxOutputTokens({ deepThink: true }), {
    stepMaxOutputTokens: 4096,
    retryMaxOutputTokens: 1024,
  });

  const repository = new MemoryRepository();
  const capturedBodies = [];
  let mode = "standard";

  const fetchImpl = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    capturedBodies.push(body);
    if (mode === "retry_first") {
      mode = "retry_second";
      return makeJsonTextResponse("已生成预览卡，核对确认后即可生效！");
    }
    if (mode === "retry_second") {
      return makeJsonToolCallResponse("tc-retry-1", "preview_remediation", {
        excessKcal: 450,
        spreadDays: 3,
      });
    }
    return makeJsonTextResponse("今天蛋白质摄入很稳。");
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository);

  // 1) Standard mode -> 2048
  const stdRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "今天吃得怎么样？", stream: false, deepThink: false },
  });
  assert.equal(stdRes.statusCode, 200);
  assert.equal(capturedBodies[0].max_tokens, 2048);

  // 2) deepThink mode -> 4096
  const dtRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "请深度分析我这周碳水循环策略", stream: false, deepThink: true },
  });
  assert.equal(dtRes.statusCode, 200);
  assert.equal(capturedBodies[1].max_tokens, 4096);
  assert.deepEqual(capturedBodies[1].thinking, { type: "enabled" });

  // 3) retriedWithRequired -> first call 2048, retry call 1024
  mode = "retry_first";
  const retryRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "晚上火锅吃超了 450 大卡怎么补救", stream: false, deepThink: false },
  });
  assert.equal(retryRes.statusCode, 200);
  assert.equal(capturedBodies.length, 4);
  assert.equal(capturedBodies[2].max_tokens, 2048);
  assert.equal(capturedBodies[3].max_tokens, 1024);

  await app.close();
});

test("preview_weekly_recipes: 扣减额外每日额度、额度耗尽时拒绝调上游模型、同轮第二次调用返回 limit_reached", async () => {
  // Part A: single turn tries to invoke preview_weekly_recipes twice -> 1st charges 1 extra unit, 2nd returns limit_reached
  const repository = new MemoryRepository();
  let agentStep = 0;
  let recipeUpstreamCalls = 0;
  let secondToolOutput = null;

  const fetchImpl = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    if (!hasTools) {
      recipeUpstreamCalls += 1;
      return makeWeeklyRecipeAiResponse();
    }
    agentStep += 1;
    if (agentStep === 1) {
      return makeJsonToolCallResponse("tc-rec-1", "preview_weekly_recipes", {
        weekTarget: "this_week",
        daysCount: 5,
      });
    }
    if (agentStep === 2) {
      return makeJsonToolCallResponse("tc-rec-2", "preview_weekly_recipes", {
        weekTarget: "next_week",
        daysCount: 5,
      });
    }
    // Capture tool result from the 2nd tool call sent back to the LLM
    const toolMessages = (body.messages || []).filter((m) => m.role === "tool");
    const lastToolMsg = toolMessages[toolMessages.length - 1];
    if (lastToolMsg) {
      secondToolOutput =
        typeof lastToolMsg.content === "string"
          ? JSON.parse(lastToolMsg.content)
          : lastToolMsg.content;
    }
    return makeJsonTextResponse("已为你生成本周食谱预览卡。");
  };

  const app = await buildApp({
    config: { ...baseConfig, aiDailyLimit: 5 },
    repository,
    fetchImpl,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: { message: "帮我生成本周和下周食谱", stream: false, deepThink: false },
  });
  assert.equal(res.statusCode, 200);
  const json = res.json();
  assert.equal(recipeUpstreamCalls, 1, "同轮嵌套周食谱上游模型最多调用 1 次");
  assert.equal(json.cards.filter((c) => c.type === "weekly_recipes_preview").length, 1);
  assert.equal(json.quota.usedToday, 2, "Agent 顶层 1 次 + 嵌套周食谱 1 次 = 2 额度");
  assert.equal(json.quota.remaining, 3);
  assert.equal(secondToolOutput?.status, "limit_reached");
  await app.close();

  // Part B: quota exhausted (dailyLimit = 1 -> top-level turn consumes 1, nested recipe call must be blocked)
  const repoExhausted = new MemoryRepository();
  let exhaustedStep = 0;
  let exhaustedRecipeUpstreamCalls = 0;
  let quotaToolOutput = null;

  const fetchExhausted = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    if (!hasTools) {
      exhaustedRecipeUpstreamCalls += 1;
      return makeWeeklyRecipeAiResponse();
    }
    exhaustedStep += 1;
    if (exhaustedStep === 1) {
      return makeJsonToolCallResponse("tc-rec-exhausted", "preview_weekly_recipes", {
        weekTarget: "this_week",
        daysCount: 5,
      });
    }
    const toolMessages = (body.messages || []).filter((m) => m.role === "tool");
    const lastToolMsg = toolMessages[toolMessages.length - 1];
    if (lastToolMsg) {
      quotaToolOutput =
        typeof lastToolMsg.content === "string"
          ? JSON.parse(lastToolMsg.content)
          : lastToolMsg.content;
    }
    return makeJsonTextResponse("今日 AI 额度已用完，暂时无法生成周食谱。");
  };

  const appExhausted = await buildApp({
    config: { ...baseConfig, aiDailyLimit: 1 },
    repository: repoExhausted,
    fetchImpl: fetchExhausted,
    logger: false,
  });
  const bob = await createAuthedUser(appExhausted, repoExhausted, "bob");

  const exRes = await appExhausted.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: bob.headers,
    payload: { message: "生成本周食谱", stream: false, deepThink: false },
  });
  assert.equal(exRes.statusCode, 200);
  const exJson = exRes.json();
  assert.equal(exhaustedRecipeUpstreamCalls, 0, "额度耗尽时绝不能调用上游食谱模型");
  assert.equal(exJson.cards.filter((c) => c.type === "weekly_recipes_preview").length, 0);
  assert.equal(quotaToolOutput?.status, "quota_exhausted");
  assert.equal(exJson.quota.usedToday, 1);
  assert.equal(exJson.quota.remaining, 0);
  await appExhausted.close();
});

test("并发安全: 4 路并发 agent turn 同时触发 preview_weekly_recipes 不会死锁 aiQueue", async () => {
  const repository = new MemoryRepository();
  const stepByTurn = new Map();

  const fetchImpl = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    if (!hasTools) {
      await new Promise((r) => setTimeout(r, 25));
      return makeWeeklyRecipeAiResponse();
    }
    const userMsg = (body.messages || []).findLast((m) => m.role === "user");
    const key =
      typeof userMsg?.content === "string"
        ? userMsg.content
        : JSON.stringify(userMsg?.content || "");
    const nextStep = (stepByTurn.get(key) || 0) + 1;
    stepByTurn.set(key, nextStep);
    if (nextStep === 1) {
      return makeJsonToolCallResponse(
        `tc-${nextStep}-${Math.random().toString(16).slice(2, 6)}`,
        "preview_weekly_recipes",
        {
          weekTarget: "this_week",
          daysCount: 5,
        },
      );
    }
    return makeJsonTextResponse("并发周食谱已生成。");
  };

  // Saturate longAiQueue (maxConcurrent: 2, maxQueue: 8) with 4 simultaneous turns
  const app = await buildApp({
    config: {
      ...baseConfig,
      aiDailyLimit: 50,
      aiMaxConcurrent: 4,
      aiMaxQueue: 16,
      aiLongMaxConcurrent: 2,
      aiLongMaxQueue: 8,
    },
    repository,
    fetchImpl,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  const turns = await Promise.all(
    [1, 2, 3, 4].map((idx) =>
      app.inject({
        method: "POST",
        url: "/api/v1/assistant/agent",
        headers: alice.headers,
        payload: { message: `请生成第 ${idx} 版周食谱`, stream: false, deepThink: false },
      }),
    ),
  );

  for (const res of turns) {
    assert.equal(res.statusCode, 200);
    const json = res.json();
    assert.equal(json.cards.filter((c) => c.type === "weekly_recipes_preview").length, 1);
  }
  // 4 agent turns + 4 nested recipe calls = 8 quota units
  const peek = await repository.peekAIQuota(alice.user.id, 50);
  assert.equal(peek.usedToday, 8);
  await app.close();
});

test("UTC 配额记账: 切换 profile.timezone (Etc/GMT+12 <-> Pacific/Kiritimati) 始终映射到同一 UTC usage_date", async () => {
  const expectedUtcDate = getUtcQuotaDate();

  // 1) MemoryRepository + HTTP /api/v1/profile + /api/v1/ai/status
  const repository = new MemoryRepository();
  const app = await buildApp({
    config: { ...baseConfig, aiDailyLimit: 2 },
    repository,
    fetchImpl: async () => makeJsonTextResponse("ok"),
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  const setTzWest = await app.inject({
    method: "PUT",
    url: "/api/v1/profile",
    headers: alice.headers,
    payload: { timezone: "Etc/GMT+12" },
  });
  assert.equal(setTzWest.statusCode, 200);

  const q1 = await repository.consumeAIQuota(alice.user.id, 2, "Etc/GMT+12");
  assert.equal(q1.allowed, true);
  assert.equal(q1.usedToday, 1);

  const setTzEast = await app.inject({
    method: "PUT",
    url: "/api/v1/profile",
    headers: alice.headers,
    payload: { timezone: "Pacific/Kiritimati" },
  });
  assert.equal(setTzEast.statusCode, 200);

  const q2 = await repository.consumeAIQuota(alice.user.id, 2, "Pacific/Kiritimati");
  assert.equal(q2.allowed, true);
  assert.equal(q2.usedToday, 2);

  // 3rd call under another timezone must be blocked (zero extra quota units)
  const q3 = await repository.consumeAIQuota(alice.user.id, 2, "Etc/GMT+12");
  assert.equal(q3.allowed, false);
  assert.equal(q3.remaining, 0);

  // Verify underlying usage map contains ONLY the UTC date key
  const usageKeys = [...repository.usage.keys()];
  assert.deepEqual(usageKeys, [`${alice.user.id}:${expectedUtcDate}`]);

  const statusRes = await app.inject({
    method: "GET",
    url: "/api/v1/ai/status",
    headers: alice.headers,
  });
  assert.equal(statusRes.statusCode, 200);
  assert.equal(statusRes.json().usedToday, 2);
  assert.equal(statusRes.json().remaining, 0);
  await app.close();

  // 2) PostgresRepository SQL parameter check (mock pool)
  const seenDates = [];
  const fakePool = {
    query: async (_sql, params) => {
      seenDates.push(params[1]);
      return { rows: [{ request_count: seenDates.length }] };
    },
  };
  const pgRepo = Object.create(PostgresRepository.prototype);
  pgRepo.pool = fakePool;
  await pgRepo.consumeAIQuota("user-1", 10, "Etc/GMT+12");
  await pgRepo.consumeAIQuota("user-1", 10, "Pacific/Kiritimati");
  assert.deepEqual(seenDates, [expectedUtcDate, expectedUtcDate]);
});

test("audioParser: 纯 JS 解析 WAV / Ogg Opus / MP4 / WebM / MP3 时长，并拒绝伪造魔数或损坏头", () => {
  const wav = inspectAudioBuffer(buildWavBuffer(12.5), "audio/wav");
  assert.equal(wav.container, "wav");
  assert.ok(Math.abs(wav.durationSec - 12.5) < 0.05);

  const ogg = inspectAudioBuffer(buildOggOpusBuffer(18.2), "audio/ogg");
  assert.equal(ogg.container, "ogg");
  assert.ok(Math.abs(ogg.durationSec - 18.2) < 0.05);

  const mp4v0 = inspectAudioBuffer(buildMp4Buffer(9.4, { version: 0 }), "audio/mp4");
  assert.equal(mp4v0.container, "mp4");
  assert.ok(Math.abs(mp4v0.durationSec - 9.4) < 0.05);

  const mp4v1 = inspectAudioBuffer(buildMp4Buffer(24.6, { version: 1 }), "audio/m4a");
  assert.equal(mp4v1.container, "mp4");
  assert.ok(Math.abs(mp4v1.durationSec - 24.6) < 0.05);

  const webmInfo = inspectAudioBuffer(buildWebmBuffer(14.3), "audio/webm");
  assert.equal(webmInfo.container, "webm");
  assert.ok(Math.abs(webmInfo.durationSec - 14.3) < 0.05);

  const webmCluster = inspectAudioBuffer(
    buildWebmBuffer(22.1, { clusterOnly: true }),
    "audio/webm",
  );
  assert.equal(webmCluster.container, "webm");
  assert.ok(Math.abs(webmCluster.durationSec - 22.1) < 0.05);

  const mp3Xing = inspectAudioBuffer(
    buildMp3Buffer(15.0, { withId3: true, useXing: true }),
    "audio/mpeg",
  );
  assert.equal(mp3Xing.container, "mp3");
  assert.ok(Math.abs(mp3Xing.durationSec - 15.0) < 0.1);

  const mp3Cbr = inspectAudioBuffer(
    buildMp3Buffer(2.0, { withId3: false, useXing: false }),
    "audio/mp3",
  );
  assert.equal(mp3Cbr.container, "mp3");
  assert.ok(Math.abs(mp3Cbr.durationSec - 2.0) < 0.1);

  // Per-codec byte limits
  assert.equal(getMaxAudioBytesForMime("audio/wav"), MAX_AUDIO_UPLOAD_BYTES);
  assert.equal(getMaxAudioBytesForMime("audio/ogg"), MAX_COMPRESSED_AUDIO_UPLOAD_BYTES);
  assert.equal(getMaxAudioBytesForMime("audio/webm"), MAX_COMPRESSED_AUDIO_UPLOAD_BYTES);
  assert.equal(getMaxAudioBytesForMime("audio/mp4"), MAX_COMPRESSED_AUDIO_UPLOAD_BYTES);
  assert.equal(getMaxAudioBytesForMime("audio/mpeg"), MAX_COMPRESSED_AUDIO_UPLOAD_BYTES);

  // Mismatched magic bytes rejected with 400
  assert.throws(
    () => inspectAudioBuffer(buildWavBuffer(5), "audio/ogg"),
    (err) => err.statusCode === 400,
  );
  assert.throws(
    () => inspectAudioBuffer(Buffer.from("not-an-audio-file-at-all"), "audio/webm"),
    (err) => err.statusCode === 400,
  );
});

test("parse-audio & transcribe-audio: 服务端阻断 31s 音频（省略或伪造 durationSec=5）、阻断 >512KiB 压缩音频与伪造魔数", async () => {
  const repository = new MemoryRepository();
  let upstreamCalled = 0;
  const fetchImpl = async () => {
    upstreamCalled += 1;
    return new Response(JSON.stringify({ text: "ok", duration_ms: 5000 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const app = await buildApp({
    config: { ...baseConfig, aiBaseURL: "https://api.deepseek.com/v1", aiKey: "sk-ds-test" },
    repository,
    fetchImpl,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  const wav31s = buildWavBuffer(31);
  const ogg31s = buildOggOpusBuffer(31);

  for (const endpoint of ["/api/v1/assistant/parse-audio", "/api/v1/assistant/transcribe-audio"]) {
    // 1) 31s audio with durationSec omitted -> 400 before upstream
    const mpOmitted = buildMultipartPayload({
      fields: {},
      file: { field: "audio", filename: "long.wav", mime: "audio/wav", buffer: wav31s },
    });
    const resOmitted = await app.inject({
      method: "POST",
      url: endpoint,
      headers: { ...alice.headers, ...mpOmitted.headers },
      payload: mpOmitted.payload,
    });
    assert.equal(
      resOmitted.statusCode,
      400,
      `${endpoint} should reject 31s WAV when durationSec omitted`,
    );

    // 2) 31s audio with spoofed durationSec=5 -> 400 before upstream
    const mpSpoofed = buildMultipartPayload({
      fields: { durationSec: "5" },
      file: { field: "audio", filename: "spoof.ogg", mime: "audio/ogg", buffer: ogg31s },
    });
    const resSpoofed = await app.inject({
      method: "POST",
      url: endpoint,
      headers: { ...alice.headers, ...mpSpoofed.headers },
      payload: mpSpoofed.payload,
    });
    assert.equal(
      resSpoofed.statusCode,
      400,
      `${endpoint} should reject 31s Ogg even when durationSec=5`,
    );

    // 3) Compressed audio > 512 KiB -> 413 before upstream
    const oversizedOgg = Buffer.concat([
      buildOggOpusBuffer(10),
      Buffer.alloc(MAX_COMPRESSED_AUDIO_UPLOAD_BYTES + 64, 0),
    ]);
    const mpBigCompressed = buildMultipartPayload({
      fields: { durationSec: "10" },
      file: { field: "audio", filename: "big.ogg", mime: "audio/ogg", buffer: oversizedOgg },
    });
    const resBigCompressed = await app.inject({
      method: "POST",
      url: endpoint,
      headers: { ...alice.headers, ...mpBigCompressed.headers },
      payload: mpBigCompressed.payload,
    });
    assert.equal(
      resBigCompressed.statusCode,
      413,
      `${endpoint} should reject >512KiB compressed audio`,
    );

    // 4) Mismatched magic bytes -> 400 before upstream
    const mpMismatch = buildMultipartPayload({
      fields: { durationSec: "5" },
      file: { field: "audio", filename: "fake.mp4", mime: "audio/mp4", buffer: buildWavBuffer(5) },
    });
    const resMismatch = await app.inject({
      method: "POST",
      url: endpoint,
      headers: { ...alice.headers, ...mpMismatch.headers },
      payload: mpMismatch.payload,
    });
    assert.equal(resMismatch.statusCode, 400, `${endpoint} should reject magic-byte mismatch`);
  }

  assert.equal(upstreamCalled, 0, "所有非法音频必须在到达上游 ASR 前被拦截");

  // 5) Valid 1.2 MiB PCM WAV (20s <= 30s, <= 2 MiB) succeeds on /transcribe-audio
  const validLargeWav = buildWavBuffer(20, { payloadBytes: 640_000 });
  const mpValidWav = buildMultipartPayload({
    fields: {},
    file: { field: "audio", filename: "ok20s.wav", mime: "audio/wav", buffer: validLargeWav },
  });
  const okWavRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/transcribe-audio",
    headers: { ...alice.headers, ...mpValidWav.headers },
    payload: mpValidWav.payload,
  });
  assert.equal(okWavRes.statusCode, 200);
  assert.equal(upstreamCalled, 1);

  await app.close();
});

test("audio uploads: 并发音频内存预算超限时返回 503，并在失败或完成后归零", async () => {
  const repository = new MemoryRepository();
  const firstStarted = createDeferred();
  const holdFirst = createDeferred();
  let upstreamCalls = 0;

  const fetchImpl = async () => {
    upstreamCalls += 1;
    firstStarted.resolve();
    await holdFirst.promise;
    return new Response(JSON.stringify({ text: "一碗牛肉面", duration_ms: 5000 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const app = await buildApp({
    config: {
      ...baseConfig,
      aiBaseURL: "https://api.deepseek.com/v1",
      aiKey: "sk-ds-test",
      aiFastMaxConcurrent: 3,
      aiFastMaxQueue: 2,
      aiMaxImageBudgetBytes: 256 * 1024, // 256 KiB shared budget
    },
    repository,
    fetchImpl,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  const wavFirst = buildWavBuffer(10, { payloadBytes: 200 * 1024 });
  const mpFirst = buildMultipartPayload({
    fields: {},
    file: { field: "audio", filename: "first.wav", mime: "audio/wav", buffer: wavFirst },
  });
  const reqFirst = app.inject({
    method: "POST",
    url: "/api/v1/assistant/transcribe-audio",
    headers: { ...alice.headers, ...mpFirst.headers },
    payload: mpFirst.payload,
  });
  await firstStarted.promise;

  const midStatus = (
    await app.inject({ method: "GET", url: "/api/v1/ai/status", headers: alice.headers })
  ).json();
  assert.equal(midStatus.imageBudget.activeBytes, wavFirst.length);

  // 1) Pre-flight content-length rejection (> availableBytes + 64 KiB slack) -> 503
  const wavTooBigPreFlight = buildWavBuffer(10, { payloadBytes: 180 * 1024 });
  const mpPreFlight = buildMultipartPayload({
    fields: {},
    file: {
      field: "audio",
      filename: "preflight.wav",
      mime: "audio/wav",
      buffer: wavTooBigPreFlight,
    },
  });
  const resPreFlight = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/transcribe-audio",
    headers: { ...alice.headers, ...mpPreFlight.headers },
    payload: mpPreFlight.payload,
  });
  assert.equal(resPreFlight.statusCode, 503);

  // 2) Streaming chunk reservation rejection (passes pre-flight slack, exceeds remaining 56 KiB) -> 503
  const wavChunkOverflow = buildWavBuffer(10, { payloadBytes: 90 * 1024 });
  const mpChunkOverflow = buildMultipartPayload({
    fields: {},
    file: {
      field: "audio",
      filename: "chunk-overflow.wav",
      mime: "audio/wav",
      buffer: wavChunkOverflow,
    },
  });
  const resChunkOverflow = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-audio",
    headers: { ...alice.headers, ...mpChunkOverflow.headers },
    payload: mpChunkOverflow.payload,
  });
  assert.equal(resChunkOverflow.statusCode, 503);

  // Active budget stays exactly at first upload's size with zero leaks
  const afterRejects = (
    await app.inject({ method: "GET", url: "/api/v1/ai/status", headers: alice.headers })
  ).json();
  assert.equal(afterRejects.imageBudget.activeBytes, wavFirst.length);
  assert.equal(upstreamCalls, 1);

  holdFirst.resolve();
  const resFirst = await reqFirst;
  assert.equal(resFirst.statusCode, 200);

  const finalStatus = (
    await app.inject({ method: "GET", url: "/api/v1/ai/status", headers: alice.headers })
  ).json();
  assert.equal(finalStatus.imageBudget.activeBytes, 0);

  // 3) inspectAudioBuffer error after buffering must also release reserved budget bytes
  const mpBadMagic = buildMultipartPayload({
    fields: {},
    file: {
      field: "audio",
      filename: "bad.mp4",
      mime: "audio/mp4",
      buffer: buildWavBuffer(5, { payloadBytes: 8192 }),
    },
  });
  const resBadMagic = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/transcribe-audio",
    headers: { ...alice.headers, ...mpBadMagic.headers },
    payload: mpBadMagic.payload,
  });
  assert.equal(resBadMagic.statusCode, 400);
  const afterBadMagic = (
    await app.inject({ method: "GET", url: "/api/v1/ai/status", headers: alice.headers })
  ).json();
  assert.equal(afterBadMagic.imageBudget.activeBytes, 0);

  await app.close();
});

test("audio uploads: 多音频文件部分返回 400 并释放已占用的内存预算", async () => {
  const repository = new MemoryRepository();
  let upstreamCalls = 0;
  const fetchImpl = async () => {
    upstreamCalls += 1;
    return new Response(JSON.stringify({ text: "ok", duration_ms: 5000 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const app = await buildApp({
    config: { ...baseConfig, aiBaseURL: "https://api.deepseek.com/v1", aiKey: "sk-ds-test" },
    repository,
    fetchImpl,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  const wav = buildWavBuffer(5, { payloadBytes: 4096 });
  for (const endpoint of ["/api/v1/assistant/parse-audio", "/api/v1/assistant/transcribe-audio"]) {
    const mpTwoAudio = buildMultipartPayload({
      fields: {},
      files: [
        { field: "audio", filename: "one.wav", mime: "audio/wav", buffer: wav },
        { field: "file", filename: "two.wav", mime: "audio/wav", buffer: wav },
      ],
    });
    const res = await app.inject({
      method: "POST",
      url: endpoint,
      headers: { ...alice.headers, ...mpTwoAudio.headers },
      payload: mpTwoAudio.payload,
    });
    assert.equal(res.statusCode, 400, `${endpoint} should reject multiple audio parts with 400`);

    const status = (
      await app.inject({ method: "GET", url: "/api/v1/ai/status", headers: alice.headers })
    ).json();
    assert.equal(status.imageBudget.activeBytes, 0);
  }

  assert.equal(upstreamCalls, 0);
  await app.close();
});

test("audio uploads: 客户端断连中止上传时返回 499 并释放 fast 泳道槽位与内存预算", async () => {
  const repository = new MemoryRepository();
  let upstreamCalls = 0;
  const fetchImpl = async () => {
    upstreamCalls += 1;
    return new Response(JSON.stringify({ text: "ok", duration_ms: 5000 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const app = await buildApp({
    config: {
      ...baseConfig,
      aiBaseURL: "https://api.deepseek.com/v1",
      aiKey: "sk-ds-test",
      aiFastMaxConcurrent: 1,
      aiFastMaxQueue: 1,
    },
    repository,
    fetchImpl,
    logger: false,
  });

  const recordedStatuses = [];
  let statusRecorded = createDeferred();
  app.addHook("onSend", async (request, reply) => {
    if (request.url.startsWith("/api/v1/assistant/")) {
      recordedStatuses.push({ url: request.url, statusCode: reply.statusCode });
      statusRecorded.resolve(reply.statusCode);
    }
  });

  const baseURL = await app.listen({ host: "127.0.0.1", port: 0 });
  try {
    const alice = await createAuthedUser(app, repository);
    const { port } = new URL(baseURL);

    for (const endpoint of [
      "/api/v1/assistant/parse-audio",
      "/api/v1/assistant/transcribe-audio",
    ]) {
      statusRecorded = createDeferred();
      const boundary = "----AudioAbortTestBoundary";
      const partialWav = buildWavBuffer(5, { payloadBytes: 8192 });
      const headerChunk = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="partial.wav"\r\nContent-Type: audio/wav\r\n\r\n`,
        "utf8",
      );

      await new Promise((resolve) => {
        const req = http.request({
          host: "127.0.0.1",
          port: Number(port),
          method: "POST",
          path: endpoint,
          headers: {
            ...alice.headers,
            "content-type": `multipart/form-data; boundary=${boundary}`,
            "transfer-encoding": "chunked",
          },
        });
        req.on("error", () => resolve());
        req.write(headerChunk);
        req.write(partialWav.subarray(0, 2048));
        setTimeout(() => {
          req.destroy();
          resolve();
        }, 40);
      });

      const recordedCode = await Promise.race([
        statusRecorded.promise,
        new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      assert.equal(recordedCode, 499, `${endpoint} should record HTTP 499 on client disconnect`);

      let status = null;
      for (let i = 0; i < 40; i += 1) {
        const sRes = await fetch(`${baseURL}/api/v1/ai/status`, { headers: alice.headers });
        status = await sRes.json();
        if (
          status.lanes.fast.activeRequests === 0 &&
          status.lanes.fast.queuedRequests === 0 &&
          status.imageBudget.activeBytes === 0
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(status.lanes.fast.activeRequests, 0, `${endpoint} must release fast slot`);
      assert.equal(status.lanes.fast.queuedRequests, 0, `${endpoint} must clear fast queue`);
      assert.equal(status.imageBudget.activeBytes, 0, `${endpoint} must release imageBudget`);
    }

    assert.equal(upstreamCalls, 0);
  } finally {
    await app.close();
  }
});

test("multipart parsers: 含 __proto__ 字段名时使用 null-prototype 映射且不污染 Object.prototype", async () => {
  const repository = new MemoryRepository();
  const fetchImpl = async (url, opts) => {
    const isAudioReq =
      String(url).includes("/audio/") ||
      (typeof opts?.body === "string" && opts.body.includes("input_audio")) ||
      opts?.body instanceof FormData;
    if (isAudioReq) {
      return new Response(JSON.stringify({ text: "一份鸡胸肉沙拉", duration_ms: 4000 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return makeJsonTextResponse(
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
    config: { ...baseConfig, aiBaseURL: "https://api.deepseek.com/v1", aiKey: "sk-ds-test" },
    repository,
    fetchImpl,
    logger: false,
  });

  // Inject synthetic __proto__/constructor/prototype field parts past @fastify/multipart's own check
  // so we directly exercise readAudioMultipart and readMultipartOrJson's Object.create(null) map.
  let injectProtoField = false;
  app.addHook("onRequest", async (request) => {
    if (!injectProtoField || typeof request.parts !== "function") return;
    const origParts = request.parts.bind(request);
    request.parts = (...args) => {
      const iter = origParts(...args);
      return (async function* () {
        yield { type: "field", fieldname: "__proto__", value: '{"polluted":"yes"}' };
        yield { type: "field", fieldname: "constructor", value: "evil" };
        yield { type: "field", fieldname: "prototype", value: "evil" };
        for await (const part of iter) {
          yield part;
        }
      })();
    };
  });

  const alice = await createAuthedUser(app, repository);

  // 1) Raw HTTP multipart with __proto__ field is blocked cleanly without polluting Object.prototype
  const mpRawProto = buildMultipartPayload({
    fields: [["__proto__", '{"polluted":"yes"}']],
    file: {
      field: "audio",
      filename: "safe.wav",
      mime: "audio/wav",
      buffer: buildWavBuffer(4, { payloadBytes: 2048 }),
    },
  });
  const rawProtoRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/transcribe-audio",
    headers: { ...alice.headers, ...mpRawProto.headers },
    payload: mpRawProto.payload,
  });
  assert.equal(rawProtoRes.statusCode, 400);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);

  // 2) readAudioMultipart safely stores __proto__ on its null-prototype fields map
  injectProtoField = true;
  const mpAudio = buildMultipartPayload({
    fields: { durationSec: "4" },
    file: {
      field: "audio",
      filename: "safe.wav",
      mime: "audio/wav",
      buffer: buildWavBuffer(4, { payloadBytes: 2048 }),
    },
  });
  const audioRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/transcribe-audio",
    headers: { ...alice.headers, ...mpAudio.headers },
    payload: mpAudio.payload,
  });
  assert.equal(audioRes.statusCode, 200);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);

  // 3) readMultipartOrJson safely stores __proto__ on its null-prototype fields map
  const mpMeal = buildMultipartPayload({
    fields: { description: "150g水煮鸡胸肉沙拉" },
  });
  const mealRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: { ...alice.headers, ...mpMeal.headers },
    payload: mpMeal.payload,
  });
  assert.equal(mealRes.statusCode, 200);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);

  await app.close();
});
