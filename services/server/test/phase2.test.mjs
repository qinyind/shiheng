import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AmapClient, TokenBucketRateLimiter } from "../src/amap.mjs";
import { buildApp } from "../src/app.mjs";
import { createUserAccount } from "../src/cli-create-user.mjs";
import { readConfig, resolveAiEndpoint } from "../src/config.mjs";
import { addDays } from "../src/nutritionDomain.mjs";
import {
  EVERGREEN_CHAIN_ITEMS,
  aggregateGroceryList,
  computePreFeastBuffer,
  encodeGeohash,
  getIsoWeekKey,
  getIsoWeekday,
  haversineDistanceM,
  isInMainlandChina,
} from "../src/phase2Domain.mjs";
import { MemoryRepository } from "../src/repository.mjs";

const baseConfig = {
  nodeEnv: "test",
  port: 0,
  appOrigin: "https://meal.example.com",
  corsOrigin: "https://meal.example.com",
  aiBaseURL: "http://cpa.internal:8317/v1/",
  aiKey: "test-key",
  aiModel: "gemini-3.7-flash-high",
  aiVisionBaseURL: "",
  aiVisionKey: "",
  aiVisionModel: "",
  aiTimeoutMs: 55_000,
  aiDailyLimit: 100,
  aiMaxConcurrent: 4,
  aiMaxQueue: 16,
  amapApiKey: "",
  amapMaxQps: 2,
  amapCacheTtlHours: 24,
  vapidPublicKey: "",
  vapidPrivateKey: "",
  vapidSubject: "mailto:test@example.com",
  defaultTimezone: "Asia/Shanghai",
};

async function createAuthedUser(
  app,
  repository,
  { username = "alice", password = "strong-password-1", displayName = "Alice" } = {},
) {
  const created = await createUserAccount({ repository, username, password, displayName });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username, password, deviceName: "iPhone 16" },
  });
  assert.equal(login.statusCode, 200);
  const body = login.json();
  return {
    user: created,
    token: body.token,
    headers: { authorization: `Bearer ${body.token}` },
  };
}

function buildMultipartPayload({ fields = {}, file = null }) {
  const boundary = `----MealMeterPhase2Boundary${Math.random().toString(16).slice(2)}`;
  const chunks = [];
  for (const [key, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
      ),
    );
  }
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field || "image"}"; filename="${file.filename || "file.bin"}"\r\nContent-Type: ${file.mime || "application/octet-stream"}\r\n\r\n`,
      ),
    );
    chunks.push(file.buffer);
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

test("Phase 2 DDL 0002_v2_phase2.sql 幂等性、表结构与环境变量配置校验", async () => {
  const ddl = await readFile(new URL("../drizzle/0002_v2_phase2.sql", import.meta.url), "utf8");
  for (const table of [
    "weekly_schedules",
    "meal_plans",
    "saved_places",
    "place_dishes",
    "amap_poi_cache",
    "insight_dismissals",
  ]) {
    assert.match(ddl, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`), `缺少表 ${table}`);
  }
  assert.match(ddl, /UNIQUE\(user_id,\s*plan_date\)/);
  assert.match(ddl, /UNIQUE\(user_id,\s*poi_id\)/);
  assert.match(ddl, /PRIMARY KEY\s*\(user_id,\s*week_key\)/);

  const compose = await readFile(new URL("../compose.yaml", import.meta.url), "utf8");
  assert.match(compose, /AI_VISION_MODEL/);
  assert.match(compose, /AMAP_API_KEY/);
  assert.match(compose, /AMAP_MAX_QPS/);

  const cfg = readConfig({});
  assert.equal(cfg.amapMaxQps, 2);
  assert.equal(cfg.amapCacheTtlHours, 24);
  assert.equal(cfg.aiVisionModel, "");
  assert.throws(() => readConfig({ AMAP_MAX_QPS: "5" }), /AMAP_MAX_QPS/);
  assert.throws(() => readConfig({ AMAP_CACHE_TTL_HOURS: "0" }), /AMAP_CACHE_TTL_HOURS/);
  assert.throws(
    () => readConfig({ AI_VISION_BASE_URL: "ftp://bad.example.com" }),
    /AI_VISION_BASE_URL/,
  );
});

test("视觉模型分流：纯文本 DeepSeek 收图返回 422 指引；配置 AI_VISION_* 自动分流图片请求", async () => {
  // 1) Pure text DeepSeek primary with NO vision config -> 422 on image, 200 on text
  const repo1 = new MemoryRepository();
  const deepseekCalls = [];
  const fetch1 = async (url, opts) => {
    const body = JSON.parse(opts.body);
    deepseekCalls.push({ url, model: body.model, auth: opts.headers.authorization });
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "水煮蛋",
                confidence: "high",
                summary: "已识别",
                ingredients: [
                  {
                    name: "水煮鸡蛋",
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
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const app1 = await buildApp({
    config: {
      ...baseConfig,
      aiModel: "deepseek-v3",
      aiBaseURL: "https://api.deepseek.com/v1",
      aiKey: "sk-ds",
    },
    repository: repo1,
    fetchImpl: fetch1,
    logger: false,
  });
  const alice1 = await createAuthedUser(app1, repo1);

  const textOk = await app1.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: alice1.headers,
    payload: { description: "两个水煮蛋" },
  });
  assert.equal(textOk.statusCode, 200);
  assert.equal(deepseekCalls.length, 1);

  const validMinimalJpeg = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x11, 0x22,
    0xff, 0xd9,
  ]);
  const imgMp = buildMultipartPayload({
    fields: { description: "看图识餐" },
    file: {
      field: "image",
      filename: "meal.jpg",
      mime: "image/jpeg",
      buffer: validMinimalJpeg,
    },
  });
  const imgBlocked = await app1.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: { ...alice1.headers, ...imgMp.headers },
    payload: imgMp.payload,
  });
  assert.equal(imgBlocked.statusCode, 422);
  assert.equal(imgBlocked.json().code, "VISION_MODEL_REQUIRED");
  assert.match(imgBlocked.json().error, /AI_VISION/);
  assert.equal(deepseekCalls.length, 1); // Never called upstream!

  // ocr-label & decide with image on text-only DeepSeek also return 422
  const ocrBlocked = await app1.inject({
    method: "POST",
    url: "/api/v1/assistant/ocr-label",
    headers: { ...alice1.headers, ...imgMp.headers },
    payload: imgMp.payload,
  });
  assert.equal(ocrBlocked.statusCode, 422);
  assert.equal(ocrBlocked.json().code, "VISION_MODEL_REQUIRED");

  const decideImgMp = buildMultipartPayload({
    fields: { mode: "menu", prompt: "看菜单选菜" },
    file: {
      field: "image",
      filename: "menu.jpg",
      mime: "image/jpeg",
      buffer: validMinimalJpeg,
    },
  });
  const decideBlocked = await app1.inject({
    method: "POST",
    url: "/api/v1/assistant/decide",
    headers: { ...alice1.headers, ...decideImgMp.headers },
    payload: decideImgMp.payload,
  });
  assert.equal(decideBlocked.statusCode, 422);
  assert.equal(decideBlocked.json().code, "VISION_MODEL_REQUIRED");
  assert.equal(deepseekCalls.length, 1);

  const status1 = await app1.inject({
    method: "GET",
    url: "/api/v1/ai/status",
    headers: alice1.headers,
  });
  assert.equal(status1.json().visionConfigured, false);
  assert.equal(status1.json().amapConfigured, false);
  await app1.close();

  // 2) Configured AI_VISION_* routes image parse-meal / ocr-label / decide to vision upstream
  const repo2 = new MemoryRepository();
  const routedCalls = [];
  const fetch2 = async (url, opts) => {
    const body = JSON.parse(opts.body);
    routedCalls.push({ url, model: body.model, auth: opts.headers.authorization });
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "视觉识别餐",
                confidence: "high",
                summary: "视觉模型解析完成",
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
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const visionCfg = {
    ...baseConfig,
    aiBaseURL: "https://api.deepseek.com/v1",
    aiKey: "sk-text",
    aiModel: "deepseek-chat",
    aiVisionBaseURL: "https://vision.internal/v1",
    aiVisionKey: "sk-vision",
    aiVisionModel: "qwen-vl-max",
  };
  assert.equal(resolveAiEndpoint(visionCfg, { hasImage: true }).model, "qwen-vl-max");
  assert.equal(resolveAiEndpoint(visionCfg, { hasImage: false }).model, "deepseek-chat");

  const app2 = await buildApp({
    config: visionCfg,
    repository: repo2,
    fetchImpl: fetch2,
    logger: false,
  });
  const alice2 = await createAuthedUser(app2, repo2);

  const validMinimalPng = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from([0x00, 0x00, 0x00, 0x0d]),
    Buffer.from("IHDR", "ascii"),
    Buffer.alloc(13, 1),
    Buffer.alloc(4, 0),
    Buffer.from([0x00, 0x00, 0x00, 0x04]),
    Buffer.from("IDAT", "ascii"),
    Buffer.from([1, 2, 3, 4]),
    Buffer.alloc(4, 0),
    Buffer.from([0x00, 0x00, 0x00, 0x00]),
    Buffer.from("IEND", "ascii"),
    Buffer.alloc(4, 0),
  ]);
  const imgMp2 = buildMultipartPayload({
    fields: { description: "拍图识别" },
    file: {
      field: "image",
      filename: "apple.png",
      mime: "image/png",
      buffer: validMinimalPng,
    },
  });
  const imgRouted = await app2.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: { ...alice2.headers, ...imgMp2.headers },
    payload: imgMp2.payload,
  });
  assert.equal(imgRouted.statusCode, 200);
  assert.equal(routedCalls[0].url, "https://vision.internal/v1/chat/completions");
  assert.equal(routedCalls[0].model, "qwen-vl-max");
  assert.equal(routedCalls[0].auth, "Bearer sk-vision");

  const status2 = await app2.inject({
    method: "GET",
    url: "/api/v1/ai/status",
    headers: alice2.headers,
  });
  assert.equal(status2.json().visionConfigured, true);
  await app2.close();

  // 3) DeepSeek V4 primary (deepseek-chat / deepseek-flash) natively supports vision without separate AI_VISION_*
  const dsV4Cfg = {
    ...baseConfig,
    aiBaseURL: "https://api.deepseek.com/v1",
    aiKey: "sk-ds-v4",
    aiModel: "deepseek-chat",
  };
  const v4Endpoint = resolveAiEndpoint(dsV4Cfg, { hasImage: true });
  assert.equal(v4Endpoint.visionUnsupported, false);
  assert.equal(v4Endpoint.model, "deepseek-chat");

  const repo3 = new MemoryRepository();
  const v4Calls = [];
  const fetch3 = async (url, opts) => {
    const body = JSON.parse(opts.body);
    v4Calls.push({ url, model: body.model });
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "煎鸡胸肉",
                confidence: "high",
                summary: "DeepSeek V4 视觉识别完成",
                ingredients: [
                  {
                    name: "熟鸡胸肉",
                    state: "cooked_panfried",
                    weightBasis: "edible",
                    grams: 150,
                    porosityClass: "dense",
                    kcal: 248,
                    proteinG: 45,
                    carbsG: 1,
                    fatG: 7,
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const app3 = await buildApp({
    config: dsV4Cfg,
    repository: repo3,
    fetchImpl: fetch3,
    logger: false,
  });
  const alice3 = await createAuthedUser(app3, repo3);
  const v4Img = await app3.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: { ...alice3.headers, ...imgMp2.headers },
    payload: imgMp2.payload,
  });
  assert.equal(v4Img.statusCode, 200);
  assert.equal(v4Calls[0].model, "deepseek-chat");
  const status3 = await app3.inject({
    method: "GET",
    url: "/api/v1/ai/status",
    headers: alice3.headers,
  });
  assert.equal(status3.json().visionConfigured, true);
  await app3.close();
});

function buildMinimalWav(durationSec = 4.2, sampleRate = 16000) {
  const byteRate = sampleRate * 2;
  const dataSize = Math.max(2, Math.round(durationSec * byteRate));
  const buf = Buffer.alloc(44 + Math.min(dataSize, 4096), 1);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

function buildMinimalMp4(durationSec = 8) {
  const ftyp = Buffer.alloc(20);
  ftyp.writeUInt32BE(20, 0);
  ftyp.write("ftyp", 4, "ascii");
  ftyp.write("M4A ", 8, "ascii");
  ftyp.write("isom", 16, "ascii");

  const mvhd = Buffer.alloc(28);
  mvhd.writeUInt32BE(28, 0);
  mvhd.write("mvhd", 4, "ascii");
  mvhd[8] = 0; // version 0
  mvhd.writeUInt32BE(1000, 20); // timescale
  mvhd.writeUInt32BE(Math.round(durationSec * 1000), 24); // duration

  const moov = Buffer.alloc(8 + mvhd.length);
  moov.writeUInt32BE(moov.length, 0);
  moov.write("moov", 4, "ascii");
  mvhd.copy(moov, 8);
  return Buffer.concat([ftyp, moov]);
}

function buildMinimalWebm(durationSec = 8.5) {
  const ebml = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01]);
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

test("语音多模态 parse-audio：成功返回可编辑 transcript+拆解卡、2MB/30s 上限校验、不支持时优雅 422 fallback='dictation'", async () => {
  const repository = new MemoryRepository();
  let mode = "ok";
  const fetchImpl = async (_url, opts) => {
    const req = JSON.parse(opts.body);
    const userMsg = req.messages.find((m) => m.role === "user");
    assert.ok(Array.isArray(userMsg?.content));
    assert.equal(userMsg.content[1].type, "input_audio");
    if (mode === "unsupported") {
      return new Response(JSON.stringify({ error: { message: "input_audio is not supported" } }), {
        status: 400,
      });
    }
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                transcript: "中午吃了200克熟米饭和150克水煮鸡胸肉",
                title: "鸡胸肉配米饭",
                confidence: "high",
                summary: "已转写语音并拆解食材",
                ingredients: [
                  {
                    name: "熟米饭",
                    state: "cooked_steamed",
                    weightBasis: "edible",
                    grams: 200,
                    porosityClass: "none",
                    kcal: 232,
                    proteinG: 5.2,
                    carbsG: 51.8,
                    fatG: 0.6,
                  },
                  {
                    name: "熟鸡胸肉",
                    state: "cooked_boiled",
                    weightBasis: "edible",
                    grams: 150,
                    porosityClass: "dense",
                    kcal: 235.5,
                    proteinG: 46.5,
                    carbsG: 0.8,
                    fatG: 4.8,
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository);

  // 1) Valid audio/webm;codecs=opus upload
  const mpOk = buildMultipartPayload({
    fields: { durationSec: "8.5", mealSlot: "lunch" },
    file: {
      field: "audio",
      filename: "voice.webm",
      mime: "audio/webm;codecs=opus",
      buffer: buildMinimalWebm(8.5),
    },
  });
  const okRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-audio",
    headers: { ...alice.headers, ...mpOk.headers },
    payload: mpOk.payload,
  });
  assert.equal(okRes.statusCode, 200);
  const okJson = okRes.json();
  assert.equal(okJson.transcript, "中午吃了200克熟米饭和150克水煮鸡胸肉");
  assert.equal(okJson.durationSec, 8.5);
  assert.equal(okJson.preview.items.length, 2);
  assert.ok(okJson.quota.remaining === 99);
  // Must NEVER write directly to meal_logs!
  assert.equal(
    (await repository.listMealsInRange(alice.user.id, "2020-01-01", "2030-01-01")).length,
    0,
  );

  // 2) >30s rejected with 400
  const mpTooLong = buildMultipartPayload({
    fields: { durationSec: "45" },
    file: { field: "audio", filename: "long.mp4", mime: "audio/mp4", buffer: buildMinimalMp4(45) },
  });
  const tooLongRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-audio",
    headers: { ...alice.headers, ...mpTooLong.headers },
    payload: mpTooLong.payload,
  });
  assert.equal(tooLongRes.statusCode, 400);

  // 3) >2MB rejected with 413
  const mpTooBig = buildMultipartPayload({
    fields: { durationSec: "10" },
    file: {
      field: "audio",
      filename: "big.wav",
      mime: "audio/wav",
      buffer: Buffer.alloc(2 * 1024 * 1024 + 128, 9),
    },
  });
  const tooBigRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-audio",
    headers: { ...alice.headers, ...mpTooBig.headers },
    payload: mpTooBig.payload,
  });
  assert.equal(tooBigRes.statusCode, 413);

  // 4) Upstream rejects audio -> graceful 422 fallback: 'dictation'
  mode = "unsupported";
  const mpFallback = buildMultipartPayload({
    fields: { mealSlot: "dinner" },
    file: { field: "audio", filename: "voice.mp4", mime: "audio/mp4", buffer: buildMinimalMp4(8) },
  });
  const fallbackRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-audio",
    headers: { ...alice.headers, ...mpFallback.headers },
    payload: mpFallback.payload,
  });
  assert.equal(fallbackRes.statusCode, 422);
  assert.equal(fallbackRes.json().fallback, "dictation");

  await app.close();
});

test("DeepSeek 原生 ASR 两步语音解析：/v1/tools/asr 转写 WAV 后串接营养核验，空录音/不支持格式优雅 422 降级", async () => {
  const repository = new MemoryRepository();
  const seenCalls = [];
  let asrText = "午饭吃了180克水煮鸡胸肉和160克熟米饭";
  const fetchImpl = async (url, opts) => {
    seenCalls.push({
      url,
      method: opts.method,
      auth: opts.headers?.Authorization || opts.headers?.authorization,
    });
    if (String(url).endsWith("/tools/asr")) {
      assert.ok(opts.body instanceof FormData, "DeepSeek ASR 必须以 multipart FormData 上传 file");
      const file = opts.body.get("file");
      assert.ok(file, "FormData 必须含 file 字段");
      return new Response(
        JSON.stringify({ request_id: "asr-req-1", text: asrText, duration_ms: 4200 }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    const req = JSON.parse(opts.body);
    const userMsg = req.messages.find((m) => m.role === "user");
    assert.match(String(userMsg?.content || ""), /180克水煮鸡胸肉/);
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "水煮鸡胸配米饭",
                confidence: "high",
                summary: "已通过 DeepSeek ASR 转写并拆解营养",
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
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const app = await buildApp({
    config: {
      ...baseConfig,
      aiBaseURL: "https://api.deepseek.com/v1",
      aiKey: "sk-ds-asr",
      aiModel: "deepseek-chat",
    },
    repository,
    fetchImpl,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  // 1) Valid WAV upload -> /tools/asr -> /chat/completions -> 200
  const mpWav = buildMultipartPayload({
    fields: { mealSlot: "lunch" },
    file: { field: "audio", filename: "meal.wav", mime: "audio/wav", buffer: buildMinimalWav(4.2) },
  });
  const okRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-audio",
    headers: { ...alice.headers, ...mpWav.headers },
    payload: mpWav.payload,
  });
  assert.equal(okRes.statusCode, 200);
  const okJson = okRes.json();
  assert.equal(okJson.transcript, asrText);
  assert.equal(okJson.durationSec, 4.2);
  assert.equal(okJson.preview.items.length, 2);
  assert.equal(seenCalls.length, 2);
  assert.equal(seenCalls[0].url, "https://api.deepseek.com/v1/tools/asr");
  assert.equal(seenCalls[1].url, "https://api.deepseek.com/v1/chat/completions");

  // 2) Silent recording (empty transcript) -> 422 fallback: 'dictation'
  asrText = "";
  const silentRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-audio",
    headers: { ...alice.headers, ...mpWav.headers },
    payload: mpWav.payload,
  });
  assert.equal(silentRes.statusCode, 422);
  assert.equal(silentRes.json().fallback, "dictation");

  // 3) Unsupported container (mp4 without client WAV transcode) -> 422 fallback: 'dictation'
  const mpRawMp4 = buildMultipartPayload({
    fields: { mealSlot: "dinner" },
    file: { field: "audio", filename: "raw.m4a", mime: "audio/mp4", buffer: buildMinimalMp4(6) },
  });
  const mp4Res = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-audio",
    headers: { ...alice.headers, ...mpRawMp4.headers },
    payload: mpRawMp4.payload,
  });
  assert.equal(mp4Res.statusCode, 422);
  assert.equal(mp4Res.json().fallback, "dictation");

  // 4) Standalone /transcribe-audio (used by PlanPage mic) returns transcript directly without calling chat completion
  asrText = "这周一三五力训，周五聚餐留350大卡";
  const callsBeforeTranscribe = seenCalls.length;
  const transcribeRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/transcribe-audio",
    headers: { ...alice.headers, ...mpWav.headers },
    payload: mpWav.payload,
  });
  assert.equal(transcribeRes.statusCode, 200);
  assert.equal(transcribeRes.json().transcript, asrText);
  assert.equal(seenCalls.length - callsBeforeTranscribe, 1);

  // 5) Spoken weekly plan inside /parse-audio returns intent="plan_command" instead of failing meal extraction
  const callsBeforePlanVoice = seenCalls.length;
  const planVoiceRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-audio",
    headers: { ...alice.headers, ...mpWav.headers },
    payload: mpWav.payload,
  });
  assert.equal(planVoiceRes.statusCode, 200);
  assert.equal(planVoiceRes.json().intent, "plan_command");
  assert.equal(planVoiceRes.json().transcript, asrText);
  assert.equal(planVoiceRes.json().preview, null);
  assert.equal(seenCalls.length - callsBeforePlanVoice, 1);

  await app.close();
});

test("周排班、聚餐蓄水 IOC 红线与等式守恒、同步联动 /today、以及一句话改排班绝不直接写库", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: { ...baseConfig, aiKey: "" }, repository, logger: false });
  const alice = await createAuthedUser(app, repository);

  await app.inject({
    method: "PUT",
    url: "/api/v1/profile",
    headers: alice.headers,
    payload: {
      sex: "male",
      age: 28,
      heightCm: 178,
      weightKg: 75,
      activityLevel: "active",
      goal: "cut",
      goalRatePct: -18,
    },
  });

  // Set Wednesday 2026-12-23 as travel, Friday 2026-12-25 as feast with excessive buffer 800 kcal
  const wedRes = await app.inject({
    method: "PUT",
    url: "/api/v1/plan/week/day",
    headers: alice.headers,
    payload: { planDate: "2026-12-23", dayType: "rest", eventType: "travel", note: "杭州出差" },
  });
  assert.equal(wedRes.statusCode, 200);
  assert.equal(wedRes.json().day.weekday, 3); // ISO Wednesday = 3

  // Verify explicit `note: null` clears note to "" and NEVER stores literal "null"
  const clearNoteRes = await app.inject({
    method: "PUT",
    url: "/api/v1/plan/week/day",
    headers: alice.headers,
    payload: { planDate: "2026-12-22", dayType: "training", eventType: "normal", note: null },
  });
  assert.equal(clearNoteRes.statusCode, 200);
  assert.equal(clearNoteRes.json().day.note, "");
  assert.notEqual(clearNoteRes.json().day.note, "null");
  const tueToday = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-22",
    headers: alice.headers,
  });
  assert.equal(tueToday.json().schedule.note, "");

  // Also verify dayStatus & meal PATCH handle `note: null` cleanly without literal "null"
  const statusNullNote = await app.inject({
    method: "POST",
    url: "/api/v1/days/2026-12-22/status",
    headers: alice.headers,
    payload: { dayType: "training", note: null },
  });
  assert.equal(statusNullNote.statusCode, 200);
  assert.equal((await repository.getDayStatus(alice.user.id, "2026-12-22")).note, "");

  const friRes = await app.inject({
    method: "PUT",
    url: "/api/v1/plan/week/day",
    headers: alice.headers,
    payload: {
      planDate: "2026-12-25",
      dayType: "training",
      eventType: "feast",
      bufferKcal: 800,
      note: "圣诞聚餐",
    },
  });
  assert.equal(friRes.statusCode, 200);
  const friDay = friRes.json().day;
  const buf = friDay.preFeastBuffer;
  assert.equal(friDay.weekday, 5); // ISO Friday = 5
  assert.ok(buf);
  assert.equal(buf.requestedBufferKcal, 800);
  assert.equal(buf.wasCapped, true);
  assert.ok(buf.cappedBufferKcal <= 350);
  assert.ok(buf.cappedBufferKcal <= Math.round(friDay.effectiveTargetKcal * 0.18));
  // Strict whole-day mathematical invariants per #46.1
  assert.equal(buf.breakfastTargetKcal + buf.lunchTargetKcal, buf.adjustedDaytimeKcal);
  assert.equal(buf.adjustedDaytimeKcal + buf.dinnerBudgetKcal, friDay.effectiveTargetKcal);
  assert.equal(buf.fatFloorG, Math.round(75 * 0.5));
  assert.match(buf.notice, /0\.5g\/kg|IOC/);

  // Verify GET /api/v1/today is synchronized with Friday training + preFeastBuffer
  const todayFri = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-25",
    headers: alice.headers,
  });
  assert.equal(todayFri.statusCode, 200);
  assert.equal(todayFri.json().dayType, "training");
  assert.equal(todayFri.json().targets.kcal, friDay.effectiveTargetKcal);
  assert.equal(todayFri.json().targets.preFeastBufferKcal, buf.cappedBufferKcal);
  assert.equal(todayFri.json().targets.daytimeTargetKcal, buf.adjustedDaytimeKcal);
  assert.equal(todayFri.json().schedule.eventType, "feast");

  // Natural language plan-command (deterministic parser when aiKey='') -> preview ONLY, MUST NOT mutate DB!
  const cmdRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/plan-command",
    headers: alice.headers,
    payload: { command: "周三出差挪到周四，周六晚聚餐留 600 大卡", startDate: "2026-12-21" },
  });
  assert.equal(cmdRes.statusCode, 200);
  const cmdBody = cmdRes.json();
  assert.ok(cmdBody.quota); // Always present per #46.3
  const changes = cmdBody.preview.changes;
  const wedChange = changes.find((c) => c.planDate === "2026-12-23");
  const thuChange = changes.find((c) => c.planDate === "2026-12-24");
  const satChange = changes.find((c) => c.planDate === "2026-12-26");
  assert.equal(wedChange.before.eventType, "travel");
  assert.equal(wedChange.after.eventType, "normal");
  assert.equal(thuChange.after.eventType, "travel");
  assert.equal(satChange.after.eventType, "feast");
  assert.ok(satChange.after.bufferKcal <= 350);
  assert.ok(satChange.safetyNotice);

  // Confirm DB was NOT modified by plan-command!
  const weekBeforeBatch = await app.inject({
    method: "GET",
    url: "/api/v1/plan/week?startDate=2026-12-21",
    headers: alice.headers,
  });
  assert.equal(
    weekBeforeBatch.json().days.find((d) => d.planDate === "2026-12-23").eventType,
    "travel",
  );
  assert.equal(
    weekBeforeBatch.json().days.find((d) => d.planDate === "2026-12-24").eventType,
    "normal",
  );

  // User confirms -> PUT /api/v1/plan/week/batch applies changes cleanly
  const batchRes = await app.inject({
    method: "PUT",
    url: "/api/v1/plan/week/batch",
    headers: alice.headers,
    payload: {
      startDate: "2026-12-21",
      days: changes.map((c) => ({ planDate: c.planDate, ...c.after })),
    },
  });
  assert.equal(batchRes.statusCode, 200);
  assert.equal(
    batchRes.json().week.days.find((d) => d.planDate === "2026-12-23").eventType,
    "normal",
  );
  assert.equal(
    batchRes.json().week.days.find((d) => d.planDate === "2026-12-24").eventType,
    "travel",
  );
  assert.equal(
    batchRes.json().week.days.find((d) => d.planDate === "2026-12-26").eventType,
    "feast",
  );

  // Pure domain edge check: low-kcal profile near IOC floor never breaches minKcal
  const lowTargetBuf = computePreFeastBuffer({
    profile: {
      sex: "female",
      age: 28,
      heightCm: 160,
      weightKg: 50,
      goal: "cut",
      activityLevel: "sedentary",
    },
    baseTargetKcal: 1200,
    requestedBufferKcal: 400,
    dayType: "rest",
  });
  assert.equal(lowTargetBuf.cappedBufferKcal, 0);
  assert.equal(lowTargetBuf.wasCapped, true);
  assert.equal(
    lowTargetBuf.breakfastTargetKcal + lowTargetBuf.lunchTargetKcal,
    lowTargetBuf.adjustedDaytimeKcal,
  );
  assert.equal(lowTargetBuf.adjustedDaytimeKcal + lowTargetBuf.dinnerBudgetKcal, 1200);

  await app.close();
});

test("AI 周食谱生成预览（不写库）+ ediblePct 毛重采买清单确定性聚合 + 保存与勾选", async () => {
  const repository = new MemoryRepository();
  const fetchImpl = async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "高蛋白轻备餐周方案",
                summary: "两天备餐覆盖高蛋白减脂需求。",
                days: [
                  {
                    planDate: "2026-12-21",
                    meals: [
                      {
                        mealSlot: "lunch",
                        title: "鸡胸肉西兰花饭",
                        kcal: 540,
                        proteinG: 48,
                        carbsG: 56,
                        fatG: 10,
                        prepMinutes: 15,
                        cookingNote: "少油煎制",
                        ingredients: [
                          { name: "鸡胸肉", category: "protein", edibleGrams: 150, ediblePct: 100 },
                          {
                            name: "西兰花",
                            category: "vegetable",
                            edibleGrams: 100,
                            ediblePct: 81,
                          },
                        ],
                      },
                    ],
                  },
                  {
                    planDate: "2026-12-22",
                    meals: [
                      {
                        mealSlot: "lunch",
                        title: "鸡胸肉香蕉沙拉",
                        kcal: 510,
                        proteinG: 45,
                        carbsG: 52,
                        fatG: 9,
                        prepMinutes: 12,
                        cookingNote: "水煮切片",
                        ingredients: [
                          {
                            name: "水煮鸡胸肉",
                            category: "protein",
                            edibleGrams: 150,
                            ediblePct: 100,
                          },
                          {
                            name: "西兰花",
                            category: "vegetable",
                            edibleGrams: 100,
                            ediblePct: 81,
                          },
                          { name: "香蕉", category: "vegetable", edibleGrams: 128, ediblePct: 64 },
                        ],
                      },
                    ],
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository);

  const genRes = await app.inject({
    method: "POST",
    url: "/api/v1/plan/generate-recipes",
    headers: alice.headers,
    payload: {
      startDate: "2026-12-21",
      daysCount: 2,
      budgetCny: 260,
      cookingMode: "self_cook",
      dislikes: ["香菜"],
    },
  });
  assert.equal(genRes.statusCode, 200);
  const preview = genRes.json().preview;
  assert.equal(preview.days.length, 2);
  assert.equal(preview.days[0].planDate, "2026-12-21");
  assert.equal(preview.days[0].weekday, 1);
  assert.equal(preview.days[0].totalKcal, 540);
  // Verify deterministic deduplication & gross-weight purchaseGrams via ediblePct!
  const chicken = preview.groceryList.find((g) => g.name.includes("鸡胸肉"));
  const broccoli = preview.groceryList.find((g) => g.name.includes("西兰花"));
  const banana = preview.groceryList.find((g) => g.name.includes("香蕉"));
  assert.equal(chicken.edibleGrams, 300);
  assert.equal(chicken.purchaseGrams, 300);
  assert.equal(broccoli.edibleGrams, 200);
  assert.equal(broccoli.ediblePct, 81);
  assert.equal(broccoli.purchaseGrams, Math.ceil(200 / 0.81)); // 247g gross
  assert.equal(banana.edibleGrams, 128);
  assert.equal(banana.ediblePct, 64);
  assert.equal(banana.purchaseGrams, 200); // 128 / 0.64 = 200g gross

  // Preview MUST NOT write to meal_plans!
  const listBefore = await app.inject({
    method: "GET",
    url: "/api/v1/plan/recipes",
    headers: alice.headers,
  });
  assert.equal(listBefore.json().mealPlans.length, 0);

  // Save plan -> appears in /api/v1/plan/recipes & /api/v1/plan/week
  const saveRes = await app.inject({
    method: "POST",
    url: "/api/v1/plan/recipes/save",
    headers: alice.headers,
    payload: preview,
  });
  assert.equal(saveRes.statusCode, 201);
  const savedPlan = saveRes.json().mealPlan;
  assert.ok(savedPlan.id);

  // Toggle grocery item checked
  const patchRes = await app.inject({
    method: "PATCH",
    url: `/api/v1/plan/recipes/${savedPlan.id}/grocery`,
    headers: alice.headers,
    payload: { itemId: broccoli.id, checked: true },
  });
  assert.equal(patchRes.statusCode, 200);
  assert.equal(
    patchRes.json().mealPlan.groceryList.find((g) => g.id === broccoli.id).checked,
    true,
  );

  // Week view includes saved mealPlan
  const weekView = await app.inject({
    method: "GET",
    url: "/api/v1/plan/week?startDate=2026-12-21",
    headers: alice.headers,
  });
  assert.equal(weekView.json().mealPlan.id, savedPlan.id);

  // Direct unit check on aggregateGroceryList
  const agg = aggregateGroceryList(preview.days);
  assert.equal(agg.length, 3);
  await app.close();
});

test("高德坐标边界判断、geohash6 24h 缓存命中、2 QPS 令牌桶限流与海外坐标不转 GCJ-02", async () => {
  // Mainland vs Hong Kong / Taiwan / South Korea / Japan / Vietnam / Overseas checks
  assert.equal(isInMainlandChina(31.2304, 121.4737), true); // Shanghai
  assert.equal(isInMainlandChina(39.9042, 116.4074), true); // Beijing
  assert.equal(isInMainlandChina(22.5431, 114.0579), true); // Shenzhen
  assert.equal(isInMainlandChina(18.2528, 109.5119), true); // Sanya (Hainan)
  assert.equal(isInMainlandChina(45.75, 126.63), true); // Harbin
  assert.equal(isInMainlandChina(22.3193, 114.1694), false); // Hong Kong
  assert.equal(isInMainlandChina(25.033, 121.5654), false); // Taipei
  assert.equal(isInMainlandChina(37.5665, 126.978), false); // Seoul
  assert.equal(isInMainlandChina(26.2124, 127.6809), false); // Okinawa
  assert.equal(isInMainlandChina(33.5902, 130.4017), false); // Fukuoka
  assert.equal(isInMainlandChina(21.0285, 105.8542), false); // Hanoi
  assert.equal(isInMainlandChina(35.6762, 139.6503), false); // Tokyo

  assert.equal(encodeGeohash(31.2304, 121.4737, 6).length, 6);
  assert.ok(haversineDistanceM(31.2304, 121.4737, 31.235, 121.4737) > 400);
  assert.ok(EVERGREEN_CHAIN_ITEMS.length >= 25);

  // Deterministic TokenBucketRateLimiter test (2 QPS -> 3rd burst request waits 500ms)
  let fakeNow = 1000;
  const waitedMs = [];
  const limiter = new TokenBucketRateLimiter({
    maxQps: 2,
    nowFn: () => fakeNow,
    sleepFn: async (ms) => {
      waitedMs.push(ms);
      fakeNow += ms;
    },
  });
  await limiter.acquire();
  await limiter.acquire();
  assert.equal(waitedMs.length, 0);
  await limiter.acquire();
  assert.equal(waitedMs.length, 1);
  assert.equal(waitedMs[0], 500);

  // AmapClient: Mainland China converts WGS-84 -> GCJ-02 and caches 24h; overseas skips convert!
  const repository = new MemoryRepository();
  const calledUrls = [];
  const fakeAmapFetch = async (url) => {
    calledUrls.push(String(url));
    if (String(url).includes("/coordinate/convert")) {
      return new Response(JSON.stringify({ status: "1", locations: "121.478200,31.228500" }), {
        status: 200,
      });
    }
    return new Response(
      JSON.stringify({
        status: "1",
        pois: [
          {
            id: "B001MCD",
            name: "麦当劳(南京西路店)",
            type: "餐饮服务;快餐厅;麦当劳",
            address: "南京西路100号",
            location: "121.479000,31.229000",
            distance: "120",
            business: { cost: "35", opentime_today: "07:00-23:00", rating: "4.6" },
          },
          {
            id: "B002LOCAL",
            name: "清蒸海鲜小馆",
            type: "餐饮服务;中餐厅;海鲜酒楼",
            address: "北京西路88号",
            location: "121.480000,31.230000",
            distance: "280",
            business: { cost: "68", opentime_today: "11:00-22:00", rating: "4.7" },
          },
        ],
      }),
      { status: 200 },
    );
  };

  const client = new AmapClient({
    apiKey: "secret-amap-key-999",
    maxQps: 2,
    cacheTtlHours: 24,
    repository,
    fetchImpl: fakeAmapFetch,
    rateLimiter: new TokenBucketRateLimiter({ maxQps: 2, nowFn: () => 0, sleepFn: async () => {} }),
  });

  // 1st call: converts WGS-84 -> GCJ-02 + calls place/around
  const first = await client.searchNearby({ lat: 31.2304, lng: 121.4737, radiusM: 1500 });
  assert.equal(first.cacheHit, false);
  assert.equal(first.coordSystem, "gcj02");
  assert.equal(first.pois.length, 2);
  assert.equal(calledUrls.length, 2);
  assert.ok(calledUrls[0].includes("/v3/assistant/coordinate/convert"));
  assert.ok(calledUrls[0].includes("coordsys=gps"));
  assert.ok(calledUrls[1].includes("/v5/place/around"));

  // 2nd call in same geohash6 cell -> 24h cache hit, ZERO additional HTTP calls!
  const second = await client.searchNearby({ lat: 31.2305, lng: 121.4738, radiusM: 1500 });
  assert.equal(second.cacheHit, true);
  assert.equal(calledUrls.length, 2);

  // Overseas (Tokyo) -> MUST NOT call coordinate/convert!
  const tokyo = await client.searchNearby({ lat: 35.6762, lng: 139.6503, radiusM: 1500 });
  assert.equal(tokyo.coordSystem, "wgs84");
  assert.equal(calledUrls.length, 3);
  assert.ok(calledUrls[2].includes("/v5/place/around"));
});

test("高德 poi_id 外食飞轮：无 Key 纯 GPS 降级、连锁匹配、AI 建议、实地回写与一键复点记账", async () => {
  // Part A: Unconfigured AMAP_API_KEY -> graceful degradation, still returns saved places by Haversine GPS!
  const repoNoKey = new MemoryRepository();
  const appNoKey = await buildApp({
    config: { ...baseConfig, amapApiKey: "", aiKey: "" },
    repository: repoNoKey,
    logger: false,
  });
  const alice0 = await createAuthedUser(appNoKey, repoNoKey);

  await appNoKey.inject({
    method: "POST",
    url: "/api/v1/places/saved",
    headers: alice0.headers,
    payload: {
      poiId: "B00_SAVED_1",
      name: "常去潮汕牛肉火锅",
      category: "潮汕牛肉火锅",
      address: "科技园路1号",
      lat: 22.544,
      lng: 114.058,
      avgCostCny: 95,
      oilRating: "light",
    },
  });

  // Also add a distant Beijing saved place (>1000km away) — MUST be filtered out by 3km radius!
  await appNoKey.inject({
    method: "POST",
    url: "/api/v1/places/saved",
    headers: alice0.headers,
    payload: {
      poiId: "B00_BEIJING_FAR",
      name: "北京远方轻食店",
      category: "轻食",
      address: "朝阳区1号",
      lat: 39.9042,
      lng: 116.4074,
      oilRating: "light",
    },
  });

  const nearbyNoKey = await appNoKey.inject({
    method: "POST",
    url: "/api/v1/places/nearby",
    headers: alice0.headers,
    payload: { lat: 22.5431, lng: 114.0579 },
  });
  assert.equal(nearbyNoKey.statusCode, 200);
  assert.equal(nearbyNoKey.json().amapConfigured, false);
  assert.equal(nearbyNoKey.json().savedPlaces.length, 1);
  assert.equal(nearbyNoKey.json().savedPlaces[0].poiId, "B00_SAVED_1");
  assert.equal(nearbyNoKey.json().savedPlaces[0].visited, true);
  assert.ok(nearbyNoKey.json().savedPlaces[0].distanceM < 300);
  assert.equal(nearbyNoKey.json().discoveredPlaces.length, 0);
  await appNoKey.close();

  // Part B: Full AMap + AI flywheel + poi_id dish writeback + one-click log + never leak AMAP_API_KEY
  const repository = new MemoryRepository();
  const secretKey = "SUPER_SECRET_AMAP_KEY_XYZ";
  const fetchImpl = async (url) => {
    const s = String(url);
    if (s.includes("/coordinate/convert")) {
      return new Response(JSON.stringify({ status: "1", locations: "121.478200,31.228500" }), {
        status: 200,
      });
    }
    if (s.includes("/place/around")) {
      return new Response(
        JSON.stringify({
          status: "1",
          pois: [
            {
              id: "B001MCD",
              name: "麦当劳(静安寺店)",
              type: "餐饮服务;快餐厅;麦当劳",
              address: "南京西路1600号",
              location: "121.479000,31.229000",
              distance: "150",
              business: { cost: "35", opentime_today: "06:00-23:00" },
            },
            {
              id: "B002BISTRO",
              name: "慢火炭烤鸡肉小馆",
              type: "餐饮服务;西餐厅",
              address: "愚园路20号",
              location: "121.480000,31.230000",
              distance: "240",
              business: { cost: "65", opentime_today: "" },
            },
          ],
        }),
        { status: 200 },
      );
    }
    // AI enrichment response for unvisited non-chain POI
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                places: [
                  {
                    poiId: "B002BISTRO",
                    fitnessScore: 88,
                    summary: "优先选炭烤去皮鸡胸配烤时蔬，避开奶油酱。",
                    recommendedDishes: ["炭烤迷迭香鸡胸肉", "黑椒烤西兰花"],
                    avoidTips: ["奶油蘑菇酱单独放或免加"],
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const app = await buildApp({
    config: { ...baseConfig, amapApiKey: secretKey },
    repository,
    fetchImpl,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  const nearby1 = await app.inject({
    method: "POST",
    url: "/api/v1/places/nearby",
    headers: alice.headers,
    payload: { lat: 31.2304, lng: 121.4737, radiusM: 1500 },
  });
  assert.equal(nearby1.statusCode, 200);
  assert.equal(nearby1.body.includes(secretKey), false, "AMAP_API_KEY 绝不可泄露给客户端");
  const n1 = nearby1.json();
  assert.equal(n1.amapConfigured, true);
  assert.equal(n1.cacheHit, false);
  assert.equal(n1.discoveredPlaces.length, 2);

  const mcd = n1.discoveredPlaces.find((p) => p.poiId === "B001MCD");
  const bistro = n1.discoveredPlaces.find((p) => p.poiId === "B002BISTRO");
  assert.ok(mcd.chainMatches.length >= 2);
  assert.ok(mcd.chainMatches[0].id);
  assert.ok(mcd.chainMatches[0].category);
  // Unsaved place nullable fields per #46.4
  assert.equal(bistro.placeId, null);
  assert.equal(bistro.lastVisitedAt, null);
  assert.equal(bistro.oilRating, null);
  assert.equal(bistro.note, null);
  assert.equal(bistro.businessHours, null);
  assert.equal(bistro.aiSuggestion.source, "ai");
  assert.equal(bistro.fitnessScore, 88);
  // AI enrichment in /places/nearby MUST go through daily quota guard!
  const aiStatusAfterNearby = await app.inject({
    method: "GET",
    url: "/api/v1/ai/status",
    headers: alice.headers,
  });
  assert.equal(aiStatusAfterNearby.json().usedToday, 1);

  // When daily AI quota is exhausted, /places/nearby silently falls back to rule_fallback and still returns 200!
  const repoQuota = new MemoryRepository();
  const appQuota = await buildApp({
    config: { ...baseConfig, amapApiKey: secretKey, aiDailyLimit: 1 },
    repository: repoQuota,
    fetchImpl,
    logger: false,
  });
  const bobQuota = await createAuthedUser(appQuota, repoQuota, { username: "bobq" });
  await repoQuota.consumeAIQuota(bobQuota.user.id, 1, "Asia/Shanghai"); // Exhaust daily AI quota
  const nearbyRuleFallback = await appQuota.inject({
    method: "POST",
    url: "/api/v1/places/nearby",
    headers: bobQuota.headers,
    payload: { lat: 31.2304, lng: 121.4737, radiusM: 1500 },
  });
  assert.equal(nearbyRuleFallback.statusCode, 200);
  const bistroFallback = nearbyRuleFallback
    .json()
    .discoveredPlaces.find((p) => p.poiId === "B002BISTRO");
  assert.equal(bistroFallback.aiSuggestion.source, "rule_fallback");
  await appQuota.close();

  // Writeback verified dish to B002BISTRO (auto-upserts saved_places via `place` payload!)
  const addDishRes = await app.inject({
    method: "POST",
    url: "/api/v1/places/B002BISTRO/dishes",
    headers: alice.headers,
    payload: {
      name: "炭烤鸡胸沙拉碗",
      grams: 350,
      kcal: 420,
      proteinG: 42,
      carbsG: 36,
      fatG: 11,
      oilNote: "油醋汁单放",
      place: {
        name: bistro.name,
        category: bistro.category,
        address: bistro.address,
        lat: bistro.lat,
        lng: bistro.lng,
        avgCostCny: bistro.avgCostCny,
        fitnessScore: 88,
        oilRating: "light",
      },
    },
  });
  assert.equal(addDishRes.statusCode, 201);
  const dishId = addDishRes.json().dish.id;
  assert.equal(addDishRes.json().dish.source, "user_logged");
  assert.equal(addDishRes.json().place.visitCount, 1);

  // Next nearby query hits 24h cache AND pins B002BISTRO at top of savedPlaces!
  const nearby2 = await app.inject({
    method: "POST",
    url: "/api/v1/places/nearby",
    headers: alice.headers,
    payload: { lat: 31.2304, lng: 121.4737, radiusM: 1500 },
  });
  assert.equal(nearby2.json().cacheHit, true);
  assert.equal(nearby2.json().savedPlaces.length, 1);
  assert.equal(nearby2.json().savedPlaces[0].poiId, "B002BISTRO");
  assert.equal(nearby2.json().savedPlaces[0].visited, true);
  assert.equal(nearby2.json().savedPlaces[0].dishes.length, 1);
  assert.equal(nearby2.json().places[0].poiId, "B002BISTRO"); // Pinned on top!

  // One-click log dish into today's meals -> increments visitCount & updates lastVisitedAt!
  const logRes = await app.inject({
    method: "POST",
    url: `/api/v1/places/B002BISTRO/dishes/${dishId}/log`,
    headers: alice.headers,
    payload: { logDate: "2026-12-26", mealSlot: "lunch" },
  });
  assert.equal(logRes.statusCode, 201);
  assert.equal(logRes.json().meal.source, "saved_place");
  assert.equal(logRes.json().meal.kcal, 420);
  assert.equal(logRes.json().place.visitCount, 2);
  assert.ok(logRes.json().place.lastVisitedAt);

  // Delete dish & delete saved place
  const delDish = await app.inject({
    method: "DELETE",
    url: `/api/v1/places/B002BISTRO/dishes/${dishId}`,
    headers: alice.headers,
  });
  assert.equal(delDish.statusCode, 200);

  const delPlace = await app.inject({
    method: "DELETE",
    url: "/api/v1/places/saved/B002BISTRO",
    headers: alice.headers,
  });
  assert.equal(delPlace.statusCode, 200);
  const savedAfterDel = await app.inject({
    method: "GET",
    url: "/api/v1/places/saved",
    headers: alice.headers,
  });
  assert.equal(savedAfterDel.json().places.length, 0);

  await app.close();
});

test("跨周隐形漏洞归因（0 餐空态、<14 天门控、>=14 天 4 类检测）与低压力 5/7 周弹性达标 + 一键忽略", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository);

  // 1) Brand-new 0-meal account exact empty state per #46.6
  const emptyRes = await app.inject({
    method: "GET",
    url: "/api/v1/insights/weekly?date=2026-12-26",
    headers: alice.headers,
  });
  assert.equal(emptyRes.statusCode, 200);
  const empty = emptyRes.json();
  assert.equal(empty.weekKey, getIsoWeekKey("2026-12-26"));
  assert.equal(empty.dismissed, false);
  assert.equal(empty.adherence.loggedDays, 0);
  assert.equal(empty.adherence.greenDays, 0);
  assert.equal(empty.adherence.feastDays, 0);
  assert.equal(empty.adherence.achieved, false);
  assert.equal(empty.adherence.days.length, 7);
  assert.equal(empty.adherence.days[0].weekday, 1);
  assert.equal(empty.adherence.days[6].weekday, 7);
  assert.equal(empty.patternAnalysis.status, "insufficient_data");
  assert.equal(empty.patternAnalysis.daysTracked, 0);
  assert.equal(empty.patternAnalysis.minRequiredDays, 14);
  assert.equal(empty.patternAnalysis.daysRemaining, 14);
  assert.deepEqual(empty.patternAnalysis.patterns, []);

  // Configure deterministic profile (male 75kg cut ~ 2000 kcal rest target)
  await app.inject({
    method: "PUT",
    url: "/api/v1/profile",
    headers: alice.headers,
    payload: {
      sex: "male",
      age: 30,
      heightCm: 178,
      weightKg: 75,
      activityLevel: "moderate",
      goal: "cut",
      goalRatePct: -18,
      trainingDayCarbSplit: false,
    },
  });

  // 2) Seed 16 days (2026-12-11 .. 2026-12-26) exhibiting:
  // - Weekend spillover (Fri-Sun overeat offsetting Mon-Thu deficit)
  // - Low-protein lunch (<25g) correlated with evening overage (>=3 low-prot days & >=3 high-prot days)
  // - High low-confidence eating-out share (>40%)
  // - Fast weight loss rate (>1.0% BW/week)
  const start = "2026-12-11";
  for (let i = 0; i < 16; i += 1) {
    const date = addDays(start, i);
    const wd = getIsoWeekday(date);
    const isWeekend = wd >= 5;

    // Steady fast drop: -0.18 kg/day (~ -1.26 kg/week > 1% of 75kg)
    await repository.upsertWeightLog(alice.user.id, {
      logDate: date,
      weightKg: Number((76.0 - i * 0.18).toFixed(2)),
      source: "manual",
    });

    if (isWeekend) {
      // Low protein lunch (<25g) + large evening dinner/snack overage + low confidence
      await repository.createMeal(alice.user.id, {
        logDate: date,
        mealSlot: "lunch",
        title: "油泼面",
        source: "ai_parse",
        confidence: "low",
        oilTier: "heavy",
        rinsed: false,
        totalGrams: 350,
        kcal: 750,
        proteinG: 16,
        carbsG: 110,
        fatG: 26,
        items: [],
      });
      await repository.createMeal(alice.user.id, {
        logDate: date,
        mealSlot: "dinner",
        title: "烧烤夜宵",
        source: "ai_parse",
        confidence: "low",
        oilTier: "heavy",
        rinsed: false,
        totalGrams: 500,
        kcal: 1850,
        proteinG: 65,
        carbsG: 150,
        fatG: 105,
        items: [],
      });
    } else {
      // Weekday: high protein lunch (>=25g) + controlled deficit (~1850 kcal vs ~2180 target, protein 155g)
      await repository.createMeal(alice.user.id, {
        logDate: date,
        mealSlot: "lunch",
        title: "鸡胸肉米饭",
        source: "manual",
        confidence: "high",
        oilTier: "light",
        rinsed: false,
        totalGrams: 350,
        kcal: 650,
        proteinG: 55,
        carbsG: 70,
        fatG: 14,
        items: [],
      });
      await repository.createMeal(alice.user.id, {
        logDate: date,
        mealSlot: "dinner",
        title: "牛肉时蔬餐",
        source: "ai_parse",
        confidence: "low",
        oilTier: "normal",
        rinsed: false,
        totalGrams: 400,
        kcal: 1200,
        proteinG: 95,
        carbsG: 110,
        fatG: 36,
        items: [],
      });
    }
  }

  // Mark Friday 2026-12-25 as feast day (amber neutral dot, no streak penalty)
  await repository.upsertDayStatus(alice.user.id, "2026-12-25", { dayStatus: "feast" });

  const fullRes = await app.inject({
    method: "GET",
    url: "/api/v1/insights/weekly?date=2026-12-26",
    headers: alice.headers,
  });
  assert.equal(fullRes.statusCode, 200);
  const full = fullRes.json();
  assert.equal(full.patternAnalysis.status, "ready");
  assert.equal(full.patternAnalysis.daysRemaining, 0);
  assert.ok(full.adherence.feastDays >= 1);
  assert.equal(full.adherence.days.find((d) => d.date === "2026-12-25").status, "feast");
  // Future planned feast day (Sunday 2026-12-27 when refDate=2026-12-26) stays 'upcoming' and does NOT inflate feastDays
  await repository.upsertWeeklySchedule(alice.user.id, {
    planDate: "2026-12-27",
    dayType: "rest",
    eventType: "feast",
    bufferKcal: 300,
    note: "周日预约聚餐",
  });
  const withFutureFeast = await app.inject({
    method: "GET",
    url: "/api/v1/insights/weekly?date=2026-12-26",
    headers: alice.headers,
  });
  assert.equal(
    withFutureFeast.json().adherence.days.find((d) => d.date === "2026-12-27").status,
    "upcoming",
  );
  assert.equal(withFutureFeast.json().adherence.feastDays, full.adherence.feastDays);

  // Historical query (?date=2026-12-21, Monday when only 11 days 12-11..12-21 exist <= refDate) MUST NOT leak future 12-22..12-26 logs into patternAnalysis!
  const histRes = await app.inject({
    method: "GET",
    url: "/api/v1/insights/weekly?date=2026-12-21",
    headers: alice.headers,
  });
  assert.equal(histRes.statusCode, 200);
  assert.equal(histRes.json().patternAnalysis.status, "insufficient_data");
  assert.equal(histRes.json().patternAnalysis.daysTracked, 11);
  assert.equal(histRes.json().patternAnalysis.daysRemaining, 3);
  assert.deepEqual(histRes.json().patternAnalysis.patterns, []);

  const codes = new Set(full.patternAnalysis.patterns.map((p) => p.code));
  assert.ok(codes.has("weekend_spillover"), `预期检出 weekend_spillover，实际: ${[...codes]}`);
  assert.ok(
    codes.has("low_protein_lunch_evening_overage"),
    `预期检出 low_protein_lunch_evening_overage，实际: ${[...codes]}`,
  );
  assert.ok(
    codes.has("high_low_confidence_share"),
    `预期检出 high_low_confidence_share，实际: ${[...codes]}`,
  );
  assert.ok(codes.has("fast_loss_rate"), `预期检出 fast_loss_rate，实际: ${[...codes]}`);
  assert.ok(full.summaryLines.length >= 2 && full.summaryLines.length <= 3);

  // Dismiss current week card
  const dismissRes = await app.inject({
    method: "POST",
    url: "/api/v1/insights/dismiss",
    headers: alice.headers,
    payload: { weekKey: full.weekKey },
  });
  assert.equal(dismissRes.statusCode, 200);
  assert.equal(dismissRes.json().dismissed, true);

  const afterDismiss = await app.inject({
    method: "GET",
    url: "/api/v1/insights/weekly?date=2026-12-26",
    headers: alice.headers,
  });
  assert.equal(afterDismiss.json().dismissed, true);

  await app.close();
});

test("Phase 2 严格多用户 user_id 隔离：周排班、食谱采买、好店菜品与周复盘忽略互不可见", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository, { username: "alice" });
  const bob = await createAuthedUser(app, repository, { username: "bob" });

  // Alice creates schedule, meal plan, saved place + dish, and dismisses weekly insight
  await app.inject({
    method: "PUT",
    url: "/api/v1/plan/week/day",
    headers: alice.headers,
    payload: {
      planDate: "2026-12-25",
      dayType: "training",
      eventType: "feast",
      bufferKcal: 300,
      note: "Alice 聚餐",
    },
  });

  const savedPlan = await app.inject({
    method: "POST",
    url: "/api/v1/plan/recipes/save",
    headers: alice.headers,
    payload: {
      weekStartDate: "2026-12-21",
      title: "Alice 周食谱",
      days: [
        {
          planDate: "2026-12-21",
          meals: [
            {
              mealSlot: "lunch",
              title: "鸡胸餐",
              kcal: 500,
              proteinG: 45,
              carbsG: 50,
              fatG: 10,
              ingredients: [{ name: "鸡胸肉", edibleGrams: 150 }],
            },
          ],
        },
      ],
    },
  });
  const alicePlanId = savedPlan.json().mealPlan.id;
  const aliceGroceryId = savedPlan.json().mealPlan.groceryList[0].id;

  await app.inject({
    method: "POST",
    url: "/api/v1/places/saved",
    headers: alice.headers,
    payload: { poiId: "B00_SHARED_POI", name: "Alice 私藏轻食店", lat: 31.23, lng: 121.47 },
  });
  const aliceDish = await app.inject({
    method: "POST",
    url: "/api/v1/places/B00_SHARED_POI/dishes",
    headers: alice.headers,
    payload: { name: "招牌鸡胸碗", grams: 300, kcal: 400, proteinG: 40, carbsG: 35, fatG: 10 },
  });
  const aliceDishId = aliceDish.json().dish.id;

  await app.inject({
    method: "POST",
    url: "/api/v1/insights/dismiss",
    headers: alice.headers,
    payload: { weekKey: "2026-W52" },
  });

  // Bob sees ZERO of Alice's Phase 2 data and cannot mutate/delete/log any of it!
  const bobWeek = await app.inject({
    method: "GET",
    url: "/api/v1/plan/week?startDate=2026-12-21",
    headers: bob.headers,
  });
  assert.equal(bobWeek.json().days.find((d) => d.planDate === "2026-12-25").eventType, "normal");
  assert.equal(bobWeek.json().mealPlan, null);

  const bobPatchGrocery = await app.inject({
    method: "PATCH",
    url: `/api/v1/plan/recipes/${alicePlanId}/grocery`,
    headers: bob.headers,
    payload: { itemId: aliceGroceryId, checked: true },
  });
  assert.equal(bobPatchGrocery.statusCode, 404);

  const bobSavedPlaces = await app.inject({
    method: "GET",
    url: "/api/v1/places/saved",
    headers: bob.headers,
  });
  assert.equal(bobSavedPlaces.json().places.length, 0);

  const bobLogAliceDish = await app.inject({
    method: "POST",
    url: `/api/v1/places/B00_SHARED_POI/dishes/${aliceDishId}/log`,
    headers: bob.headers,
    payload: {},
  });
  assert.equal(bobLogAliceDish.statusCode, 404);

  const bobDelAliceDish = await app.inject({
    method: "DELETE",
    url: `/api/v1/places/B00_SHARED_POI/dishes/${aliceDishId}`,
    headers: bob.headers,
  });
  assert.equal(bobDelAliceDish.statusCode, 404);

  const bobDelAlicePlace = await app.inject({
    method: "DELETE",
    url: "/api/v1/places/saved/B00_SHARED_POI",
    headers: bob.headers,
  });
  assert.equal(bobDelAlicePlace.statusCode, 404);

  const bobInsights = await app.inject({
    method: "GET",
    url: "/api/v1/insights/weekly?date=2026-12-26",
    headers: bob.headers,
  });
  assert.equal(bobInsights.json().dismissed, false);

  // Alice's full data export includes Phase 2 datasets
  const aliceExport = await app.inject({
    method: "GET",
    url: "/api/v1/export",
    headers: alice.headers,
  });
  assert.equal(aliceExport.json().weeklySchedules.length, 1);
  assert.equal(aliceExport.json().mealPlans.length, 1);
  assert.equal(aliceExport.json().savedPlaces.length, 1);

  await app.close();
});
