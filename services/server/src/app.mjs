import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { randomUUID } from "node:crypto";
import { createDeviceToken, safeEqual } from "./security.mjs";
import { personalUserID } from "./repository.mjs";
import { analysisHash, analyzeFood } from "./nutrition.mjs";

const maxStateBytes = 2_000_000;
const maxImageLength = 12_000_000;
const pairBodyLimit = 16_384;
const syncBodyLimit = 2_200_000;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function bearerToken(request) {
  const header = request.headers.authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

export async function buildApp({ config, repository, fetchImpl = fetch, logger = true }) {
  const app = Fastify({ logger, bodyLimit: 13_000_000, trustProxy: config.trustProxy ?? false });
  let activeAIRequests = 0;
  const inFlightAI = new Map();
  const corsOrigin = config.corsOrigin || "*";

  app.addHook("onClose", async () => {
    for (const entry of inFlightAI.values()) {
      entry.controller.abort();
    }
  });

  app.addHook("onRequest", async (request, reply) => {
    reply.header("Access-Control-Allow-Origin", corsOrigin);
    reply.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    reply.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
    reply.header("Access-Control-Max-Age", "86400");
    if (corsOrigin !== "*") reply.header("Vary", "Origin");
    if (request.method === "OPTIONS") {
      return reply.code(204).send();
    }
  });

  await app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: "1 minute",
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      error: "请求过于频繁",
      message: `请在 ${context.after} 后重试`,
    }),
  });

  app.get("/health", { config: { rateLimit: false } }, async () => ({ ok: true, service: "meal-meter", version: "0.1.0" }));

  app.post("/v1/auth/pair", {
    bodyLimit: pairBodyLimit,
    config: { rateLimit: { max: 10, timeWindow: "15 minutes", groupId: "pair" } },
  }, async (request, reply) => {
    const { pairingCode = "", deviceName = "iPhone" } = request.body || {};
    if (!safeEqual(pairingCode, config.pairingCode)) return reply.code(401).send({ error: "配对码错误" });
    const cleanName = String(deviceName).trim().slice(0, 80) || "iPhone";
    const token = createDeviceToken();
    await repository.createDevice({ id: randomUUID(), userID: personalUserID, deviceName: cleanName, token });
    return reply.code(201).send({ token, user: { id: personalUserID, name: "个人用户" } });
  });

  app.addHook("preHandler", async (request, reply) => {
    const pathname = request.url.split("?")[0];
    if (!pathname.startsWith("/v1/") || pathname === "/v1/auth/pair") return;
    const token = bearerToken(request);
    const identity = token ? await repository.authenticate(token) : null;
    if (!identity) return reply.code(401).send({ error: "设备令牌无效或已撤销" });
    request.identity = identity;
  });

  app.get("/v1/sync", async (request) => repository.getState(request.identity.userID));

  app.put("/v1/sync", {
    bodyLimit: syncBodyLimit,
    config: { rateLimit: { max: 60, timeWindow: "1 minute", groupId: "sync-write" } },
  }, async (request, reply) => {
    const { baseVersion, state } = request.body || {};
    if (!Number.isInteger(baseVersion) || baseVersion < 0 || !state || typeof state !== "object" || Array.isArray(state)) {
      return reply.code(400).send({ error: "同步数据格式无效" });
    }
    if (Buffer.byteLength(JSON.stringify(state), "utf8") > maxStateBytes) return reply.code(413).send({ error: "同步数据超过 2MB" });
    const result = await repository.putState(request.identity.userID, baseVersion, state);
    if (!result.ok) return reply.code(409).send({ error: "服务器已有更新", ...result.value });
    return result.value;
  });

  app.get("/v1/devices", async (request) => {
    const devices = await repository.listDevices(request.identity.userID);
    return {
      devices: devices.map((device) => ({
        id: device.deviceID,
        deviceName: device.deviceName,
        createdAt: device.createdAt,
        lastUsedAt: device.lastUsedAt,
        current: device.deviceID === request.identity.deviceID,
      })),
    };
  });

  app.post("/v1/devices/:id/revoke", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute", groupId: "data-rights" } },
  }, async (request, reply) => {
    const deviceID = String(request.params.id || "");
    if (!uuidPattern.test(deviceID)) return reply.code(400).send({ error: "设备 ID 格式无效" });
    const revoked = await repository.revokeDevice(request.identity.userID, deviceID);
    if (!revoked) return reply.code(404).send({ error: "设备不存在" });
    return { ok: true, revoked: true };
  });

  app.delete("/v1/data", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute", groupId: "data-rights" } },
  }, async (request) => {
    const deleted = await repository.wipeUserData(request.identity.userID);
    return { ok: true, deleted, devicesRevoked: deleted.devicesRevoked };
  });

  app.delete("/v1/ai/cache", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute", groupId: "data-rights" } },
  }, async (request) => {
    const analysesCleared = await repository.clearAiCache(request.identity.userID);
    return { ok: true, analysesCleared };
  });

  app.get("/v1/ai/status", {
    config: { rateLimit: { max: 60, timeWindow: "1 minute", groupId: "ai-status" } },
  }, async (request) => {
    if (!config.aiKey) return { configured: false, remaining: 0, dailyLimit: config.aiDailyLimit };
    const { remaining } = await repository.peekAIQuota(request.identity.userID, config.aiDailyLimit);
    return { configured: true, remaining, dailyLimit: config.aiDailyLimit };
  });

  app.post("/v1/ai/analyze-food", {
    bodyLimit: 13_000_000,
    config: { rateLimit: { max: 20, timeWindow: "1 minute", groupId: "ai-food" } },
  }, async (request, reply) => {
    if (!config.aiKey) return reply.code(503).send({ error: "服务器尚未配置 AI_API_KEY" });
    const description = String(request.body?.description || "").trim();
    const imageDataURL = String(request.body?.imageDataURL || "");
    if (!description && !imageDataURL) return reply.code(400).send({ error: "请提供食物描述或照片" });
    if (description.length > 3000) return reply.code(400).send({ error: "文字描述不能超过 3000 字" });
    if (imageDataURL && (!/^data:image\/(jpeg|png|webp);base64,/.test(imageDataURL) || imageDataURL.length > maxImageLength)) {
      return reply.code(400).send({ error: "图片仅支持 JPEG、PNG、WebP，且不能超过约 8MB" });
    }
    const inputHash = analysisHash(description, imageDataURL);
    const cached = await repository.getAnalysis(request.identity.userID, inputHash);
    if (cached) {
      const { remaining } = await repository.peekAIQuota(request.identity.userID, config.aiDailyLimit);
      return { estimate: cached, cached: true, quota: { remaining } };
    }
    const inflightKey = `${request.identity.userID}:${inputHash}`;
    const waiterToken = Symbol("ai-waiter");
    let entry = inFlightAI.get(inflightKey);
    if (entry && !entry.controller.signal.aborted) {
      entry.waiters.add(waiterToken);
    } else {
      if (activeAIRequests >= config.aiMaxConcurrent) {
        return reply.code(503).send({ error: "AI 服务繁忙，请稍后重试" });
      }
      activeAIRequests += 1;
      const controller = new AbortController();
      const created = { controller, waiters: new Set([waiterToken]), owner: waiterToken, promise: null };
      created.promise = (async () => {
        try {
          const quota = await repository.consumeAIQuota(request.identity.userID, config.aiDailyLimit);
          if (!quota.allowed) {
            return { statusCode: 429, body: { error: "今日 AI 识餐次数已用完" } };
          }
          const estimate = await analyzeFood({
            description,
            imageDataURL,
            apiKey: config.aiKey,
            model: config.aiModel,
            baseURL: config.aiBaseURL,
            fetchImpl,
            signal: controller.signal,
          });
          await repository.saveAnalysis(request.identity.userID, inputHash, estimate);
          return { statusCode: 200, estimate, remaining: quota.remaining };
        } catch (error) {
          request.log.error(error);
          return { statusCode: 502, body: { error: "AI 服务暂时不可用，请稍后重试" } };
        } finally {
          activeAIRequests -= 1;
          if (inFlightAI.get(inflightKey) === created) {
            inFlightAI.delete(inflightKey);
          }
        }
      })();
      entry = created;
      inFlightAI.set(inflightKey, entry);
    }

    let disconnected = false;
    let resolveDisconnect = null;
    // In Node >=16 HTTP, request.raw emits 'close' with destroyed=true once body EOF is read on normal requests;
    // reply.raw emits 'close' with !writableFinished && !reply.sent only when the client actually disconnects early.
    const onDisconnect = () => {
      if (disconnected || reply.raw.writableFinished || reply.sent) return;
      disconnected = true;
      entry.waiters.delete(waiterToken);
      if (entry.waiters.size === 0) {
        if (inFlightAI.get(inflightKey) === entry) {
          inFlightAI.delete(inflightKey);
        }
        entry.controller.abort();
      }
      resolveDisconnect?.({ disconnected: true });
    };
    const onAborted = () => {
      if (!reply.sent) onDisconnect();
    };
    reply.raw.on("close", onDisconnect);
    request.raw.on("aborted", onAborted);
    try {
      const result = await Promise.race([
        entry.promise,
        new Promise((resolve) => {
          if (disconnected) resolve({ disconnected: true });
          else resolveDisconnect = resolve;
        }),
      ]);
      if (result.disconnected || disconnected) {
        reply.hijack();
        return;
      }
      if (result.statusCode !== 200) {
        return reply.code(result.statusCode).send(result.body);
      }
      return {
        estimate: result.estimate,
        cached: entry.owner !== waiterToken,
        quota: { remaining: result.remaining },
      };
    } finally {
      reply.raw.off("close", onDisconnect);
      request.raw.off("aborted", onAborted);
      entry.waiters.delete(waiterToken);
    }
  });

  return app;
}
