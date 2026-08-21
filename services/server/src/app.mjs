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

function bearerToken(request) {
  const header = request.headers.authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

export async function buildApp({ config, repository, fetchImpl = fetch, logger = true }) {
  const app = Fastify({ logger, bodyLimit: 13_000_000, trustProxy: config.trustProxy || false });
  let activeAIRequests = 0;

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
    if (!request.url.startsWith("/v1/") || request.url === "/v1/auth/pair") return;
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
    const revoked = await repository.revokeDevice(request.identity.userID, request.params.id);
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
    const { remaining } = await repository.peekAIQuota(request.identity.deviceID, config.aiDailyLimit);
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
      const { remaining } = await repository.peekAIQuota(request.identity.deviceID, config.aiDailyLimit);
      return { estimate: cached, cached: true, quota: { remaining } };
    }
    if (activeAIRequests >= config.aiMaxConcurrent) {
      return reply.code(503).send({ error: "AI 服务繁忙，请稍后重试" });
    }
    activeAIRequests += 1;
    try {
      const quota = await repository.consumeAIQuota(request.identity.deviceID, config.aiDailyLimit);
      if (!quota.allowed) return reply.code(429).send({ error: "今日 AI 识餐次数已用完" });
      const estimate = await analyzeFood({
        description,
        imageDataURL,
        apiKey: config.aiKey,
        model: config.aiModel,
        baseURL: config.aiBaseURL,
        fetchImpl,
      });
      await repository.saveAnalysis(request.identity.userID, inputHash, estimate);
      return { estimate, cached: false, quota: { remaining: quota.remaining } };
    } catch (error) {
      request.log.error(error);
      return reply.code(502).send({ error: "AI 服务暂时不可用，请稍后重试" });
    } finally {
      activeAIRequests -= 1;
    }
  });

  return app;
}
