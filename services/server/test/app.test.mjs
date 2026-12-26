import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.mjs";
import { parseTrustProxy, readConfig } from "../src/config.mjs";
import { analyzeFood } from "../src/nutrition.mjs";
import { hashToken } from "../src/security.mjs";

class MemoryRepository {
  devices = new Map();
  state = { version: 0, state: {}, updatedAt: new Date().toISOString() };
  analyses = new Map();
  usage = new Map();
  async createDevice({ id, userID, token, deviceName }) {
    this.devices.set(hashToken(token), { userID, deviceName, deviceID: id, createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString(), revokedAt: null });
  }
  async authenticate(token) {
    const device = this.devices.get(hashToken(token));
    if (!device || device.revokedAt != null) return null;
    return { userID: device.userID, deviceID: device.deviceID, deviceName: device.deviceName };
  }
  async getState() { return this.state; }
  async putState(_userID, baseVersion, state) {
    if (baseVersion !== this.state.version) return { ok: false, value: this.state };
    this.state = { version: baseVersion + 1, state, updatedAt: new Date().toISOString() };
    return { ok: true, value: this.state };
  }
  async getAnalysis(_userID, key) { return this.analyses.get(key) || null; }
  async saveAnalysis(_userID, key, value) { this.analyses.set(key, value); }
  async consumeAIQuota(userID, dailyLimit) {
    const count = this.usage.get(userID) || 0;
    if (count >= dailyLimit) return { allowed: false, remaining: 0 };
    this.usage.set(userID, count + 1);
    return { allowed: true, remaining: dailyLimit - count - 1 };
  }
  async peekAIQuota(userID, dailyLimit) {
    const count = this.usage.get(userID) || 0;
    return { remaining: Math.max(0, dailyLimit - count) };
  }
  // F0-08 数据权利：设备列表 / 撤销 / 删除全部 / 清 AI 缓存
  async listDevices(userID) {
    return [...this.devices.values()]
      .filter((device) => device.userID === userID && device.revokedAt == null)
      .map((device) => ({ deviceID: device.deviceID, deviceName: device.deviceName, createdAt: device.createdAt, lastUsedAt: device.lastUsedAt }));
  }
  async revokeDevice(userID, deviceID) {
    const device = [...this.devices.values()].find((d) => d.userID === userID && d.deviceID === deviceID && d.revokedAt == null);
    if (!device) return false;
    device.revokedAt = new Date().toISOString();
    return true;
  }
  async wipeUserData(userID) {
    const devices = [...this.devices.values()].filter((d) => d.userID === userID);
    for (const device of devices) device.revokedAt = new Date().toISOString();
    // F4-04：账号日配额不随 wipe 清零，避免再配对灌满。
    const analyses = this.analyses.size;
    this.analyses.clear();
    this.state = { version: 0, state: {}, updatedAt: new Date().toISOString() };
    return { states: 1, analyses, usage: 0, devicesRevoked: devices.length };
  }
  // analyses 内存版不分 user（测试单用户），入参 userID 无需使用
  async clearAiCache() {
    const count = this.analyses.size;
    this.analyses.clear();
    return count;
  }
}

const config = {
  pairingCode: "correct-horse",
  aiBaseURL: "http://cpa.internal:8317/v1/",
  aiKey: "test-key",
  aiModel: "gemini-3.7-flash-high",
  aiDailyLimit: 100,
  aiMaxConcurrent: 2,
};

function aiEstimate(name, ...ingredients) {
  return { name, ingredients, confidence: "high", note: "测试估算" };
}

test("配对、鉴权与版本同步", async () => {
  const app = await buildApp({ config, repository: new MemoryRepository(), logger: false });
  const denied = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "wrong" } });
  assert.equal(denied.statusCode, 401);
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse", deviceName: "测试 iPhone" } });
  assert.equal(paired.statusCode, 201);
  const token = paired.json().token;
  const saved = await app.inject({ method: "PUT", url: "/v1/sync", headers: { authorization: `Bearer ${token}` }, payload: { baseVersion: 0, state: { profile: { weight: 73 } } } });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().version, 1);
  const conflict = await app.inject({ method: "PUT", url: "/v1/sync", headers: { authorization: `Bearer ${token}` }, payload: { baseVersion: 0, state: { old: true } } });
  assert.equal(conflict.statusCode, 409);
  await app.close();
});

test("AI 识餐使用结构化结果并缓存", async () => {
  const repository = new MemoryRepository();
  let calls = 0;
  const fetchImpl = async (url, options) => {
    calls += 1;
    assert.equal(url, "http://cpa.internal:8317/v1/chat/completions");
    const request = JSON.parse(options.body);
    assert.equal(request.model, "gemini-3.7-flash-high");
    assert.equal(request.reasoning_effort, "none");
    assert.deepEqual(request.thinking, { type: "disabled" });
    assert.equal(request.messages[0].role, "user");
    assert.equal(typeof request.messages[0].content, "string");
    assert.match(request.messages[0].content, /只返回一个 JSON 对象/);
    return new Response(JSON.stringify({ output_text: JSON.stringify(aiEstimate("米饭鸡胸肉", { name: "熟米饭", grams: 150, carbs: 45, protein: 3.9, fat: 0.5, kcal: 200 }, { name: "熟鸡胸肉", grams: 100, carbs: 0, protein: 25, fat: 4, kcal: 136 })) }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const app = await buildApp({ config, repository, fetchImpl, logger: false });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const headers = { authorization: `Bearer ${paired.json().token}` };
  const first = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "150克熟米饭和100克熟鸡胸肉" } });
  const second = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "150克熟米饭和100克熟鸡胸肉" } });
  assert.equal(first.statusCode, 200);
  assert.equal(first.json().estimate.ingredients.length, 2);
  assert.equal(first.json().estimate.carbs, 45);
  assert.equal(first.json().estimate.protein, 28.9);
  assert.equal(first.json().estimate.grams, 250);
  assert.equal(first.json().quota.remaining, 99);
  assert.equal(second.json().cached, true);
  assert.equal(calls, 1);
  await app.close();
});

test("AI 识餐解析 chat completions 正文", async () => {
  const estimate = aiEstimate("香蕉", { name: "香蕉", grams: 80, carbs: 18, protein: 0.9, fat: 0.2, kcal: 72 });
  const app = await buildApp({
    config,
    repository: new MemoryRepository(),
    logger: false,
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{ message: { role: "assistant", content: JSON.stringify(estimate) } }],
    }), { status: 200, headers: { "content-type": "application/json" } }),
  });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const response = await app.inject({
    method: "POST",
    url: "/v1/ai/analyze-food",
    headers: { authorization: `Bearer ${paired.json().token}` },
    payload: { description: "一根香蕉" },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().estimate.name, "香蕉");
  assert.equal(response.json().estimate.carbs, 18);
  await app.close();
});

test("配对请求体有独立大小上限", async () => {
  const app = await buildApp({ config, repository: new MemoryRepository(), logger: false });
  const response = await app.inject({
    method: "POST",
    url: "/v1/auth/pair",
    payload: { pairingCode: "correct-horse", deviceName: "x".repeat(20_000) },
  });
  assert.equal(response.statusCode, 413);
  await app.close();
});

test("AI 每日配额独立于 IP 限流", async () => {
  const limitedConfig = { ...config, aiDailyLimit: 1 };
  const estimate = aiEstimate("米饭", { name: "熟米饭", grams: 100, carbs: 25, protein: 2.6, fat: 0.3, kcal: 116 });
  const app = await buildApp({
    config: limitedConfig,
    repository: new MemoryRepository(),
    logger: false,
    fetchImpl: async () => new Response(JSON.stringify({ output_text: JSON.stringify(estimate) }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const headers = { authorization: `Bearer ${paired.json().token}` };
  const first = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "100克米饭" } });
  const exhausted = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "另一碗米饭" } });
  assert.equal(first.statusCode, 200);
  assert.equal(exhausted.statusCode, 429);
  assert.equal(exhausted.json().error, "今日 AI 识餐次数已用完");
  await app.close();
});

test("F4-04 同一账号两台设备共享每日配额", async () => {
  const estimate = aiEstimate("米饭", { name: "熟米饭", grams: 100, carbs: 25, protein: 2.6, fat: 0.3, kcal: 116 });
  const app = await buildApp({
    config: { ...config, aiDailyLimit: 1 },
    repository: new MemoryRepository(),
    logger: false,
    fetchImpl: async () => new Response(JSON.stringify({ output_text: JSON.stringify(estimate) }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  });
  const { headersFirst, headersSecond } = await pairTwoDevices(app);
  const first = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers: headersFirst, payload: { description: "100克米饭" } });
  const second = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers: headersSecond, payload: { description: "另一碗米饭" } });
  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 429);
  assert.equal(second.json().error, "今日 AI 识餐次数已用完");
  await app.close();
});

test("F4-04 删除数据后再配对不灌满当日额度", async () => {
  const estimate = aiEstimate("米饭", { name: "熟米饭", grams: 100, carbs: 25, protein: 2.6, fat: 0.3, kcal: 116 });
  const app = await buildApp({
    config: { ...config, aiDailyLimit: 1 },
    repository: new MemoryRepository(),
    logger: false,
    fetchImpl: async () => new Response(JSON.stringify({ output_text: JSON.stringify(estimate) }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const headers = { authorization: `Bearer ${paired.json().token}` };
  const first = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "100克米饭" } });
  assert.equal(first.statusCode, 200);
  const wipe = await app.inject({ method: "DELETE", url: "/v1/data", headers });
  assert.equal(wipe.statusCode, 200);
  const repaired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse", deviceName: "新设备" } });
  assert.equal(repaired.statusCode, 201);
  const again = await app.inject({
    method: "POST",
    url: "/v1/ai/analyze-food",
    headers: { authorization: `Bearer ${repaired.json().token}` },
    payload: { description: "另一碗米饭" },
  });
  assert.equal(again.statusCode, 429);
  assert.equal(again.json().error, "今日 AI 识餐次数已用完");
  await app.close();
});

test("AI 并发超过上限时快速拒绝", async () => {
  let releaseRequest;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const blocked = new Promise((resolve) => { releaseRequest = resolve; });
  const estimate = aiEstimate("苹果", { name: "苹果", grams: 150, carbs: 21, protein: 0.4, fat: 0.3, kcal: 78 });
  const app = await buildApp({
    config: { ...config, aiMaxConcurrent: 1 },
    repository: new MemoryRepository(),
    logger: false,
    fetchImpl: async () => {
      markStarted();
      await blocked;
      return new Response(JSON.stringify({ output_text: JSON.stringify(estimate) }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const headers = { authorization: `Bearer ${paired.json().token}` };
  const firstRequest = app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "苹果一" } });
  await started;
  const busy = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "苹果二" } });
  assert.equal(busy.statusCode, 503);
  assert.equal(busy.json().error, "AI 服务繁忙，请稍后重试");
  releaseRequest();
  assert.equal((await firstRequest).statusCode, 200);
  await app.close();
});

test("配对接口限制暴力尝试", async () => {
  const app = await buildApp({ config, repository: new MemoryRepository(), logger: false });
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "wrong" } });
    assert.equal(response.statusCode, 401);
  }
  const limited = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "wrong" } });
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.json().error, "请求过于频繁");
  await app.close();
});

async function pairTwoDevices(app) {
  const first = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse", deviceName: "测试 iPhone" } });
  const second = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse", deviceName: "测试 Android" } });
  return {
    firstToken: first.json().token,
    secondToken: second.json().token,
    headersFirst: { authorization: `Bearer ${first.json().token}` },
    headersSecond: { authorization: `Bearer ${second.json().token}` },
  };
}

// ---------------------------------------------------------------------------
// F0-08 数据权利、AI 披露与设备生命周期
// ---------------------------------------------------------------------------

test("列出已配对设备，标识当前设备", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config, repository, logger: false });
  const { headersFirst } = await pairTwoDevices(app);
  const response = await app.inject({ method: "GET", url: "/v1/devices", headers: headersFirst });
  assert.equal(response.statusCode, 200);
  const { devices } = response.json();
  assert.equal(devices.length, 2);
  assert.equal(devices.filter((d) => d.current === true).length, 1);
  for (const device of devices) {
    assert.ok(device.id);
    assert.ok(device.deviceName);
    assert.ok(device.createdAt);
    assert.ok(device.lastUsedAt);
  }
  await app.close();
});

test("撤销设备后其 token 无法再访问，其他设备不受影响", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config, repository, logger: false });
  const { headersFirst, headersSecond } = await pairTwoDevices(app);
  const listed = await app.inject({ method: "GET", url: "/v1/devices", headers: headersFirst });
  const second = listed.json().devices.find((d) => !d.current);
  const revoke = await app.inject({ method: "POST", url: `/v1/devices/${second.id}/revoke`, headers: headersFirst });
  assert.equal(revoke.statusCode, 200);
  assert.deepEqual(revoke.json(), { ok: true, revoked: true });
  // 已撤销设备不再出现在设备列表中
  const listedAfter = await app.inject({ method: "GET", url: "/v1/devices", headers: headersFirst });
  assert.equal(listedAfter.statusCode, 200);
  assert.equal(listedAfter.json().devices.length, 1);
  assert.equal(listedAfter.json().devices.some((d) => d.id === second.id), false);
  // 被撤销的 token 立刻失效
  const denied = await app.inject({ method: "GET", url: "/v1/sync", headers: headersSecond });
  assert.equal(denied.statusCode, 401);
  // 请求方（未撤销）仍可用
  const allowed = await app.inject({ method: "GET", url: "/v1/sync", headers: headersFirst });
  assert.equal(allowed.statusCode, 200);
  await app.close();
});

test("撤销非法 UUID 格式的设备 ID 返回 400", async () => {
  const app = await buildApp({ config, repository: new MemoryRepository(), logger: false });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const headers = { authorization: `Bearer ${paired.json().token}` };
  const response = await app.inject({ method: "POST", url: "/v1/devices/not-a-uuid/revoke", headers });
  assert.equal(response.statusCode, 400);
  assert.deepEqual(response.json(), { error: "设备 ID 格式无效" });
  await app.close();
});

test("撤销不存在的设备返回 404", async () => {
  const app = await buildApp({ config, repository: new MemoryRepository(), logger: false });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const headers = { authorization: `Bearer ${paired.json().token}` };
  const response = await app.inject({ method: "POST", url: "/v1/devices/00000000-0000-0000-0000-000000000000/revoke", headers });
  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.json(), { error: "设备不存在" });
  await app.close();
});

test("删除服务端数据后旧 token 无法再访问（验收④）", async () => {
  const repository = new MemoryRepository();
  const estimate = aiEstimate("米饭", { name: "熟米饭", grams: 100, carbs: 25, protein: 2.6, fat: 0.3, kcal: 116 });
  const fetchImpl = async () => {
    return new Response(JSON.stringify({ output_text: JSON.stringify(estimate) }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const app = await buildApp({ config, repository, fetchImpl, logger: false });
  const { headersFirst } = await pairTwoDevices(app);
  // 落地一份云端状态 + 一次 AI 识别（制造 states/analyses/usage 数据）
  await app.inject({ method: "PUT", url: "/v1/sync", headers: headersFirst, payload: { baseVersion: 0, state: { profile: { weight: 73 } } } });
  await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers: headersFirst, payload: { description: "100克米饭" } });
  const wipe = await app.inject({ method: "DELETE", url: "/v1/data", headers: headersFirst });
  assert.equal(wipe.statusCode, 200);
  const body = wipe.json();
  assert.equal(body.ok, true);
  assert.ok(body.deleted.states >= 1);
  assert.ok(body.deleted.analyses >= 1);
  assert.equal(body.deleted.usage, 0);
  assert.ok(body.deleted.devicesRevoked >= 1);
  // 请求方 token 也被撤销 → 旧 token 再也无法访问
  const denied = await app.inject({ method: "GET", url: "/v1/sync", headers: headersFirst });
  assert.equal(denied.statusCode, 401);
  await app.close();
});

test("清除 AI 缓存后同输入重新走模型（不再命中缓存）", async () => {
  const repository = new MemoryRepository();
  let calls = 0;
  const estimate = aiEstimate("苹果", { name: "苹果", grams: 150, carbs: 21, protein: 0.4, fat: 0.3, kcal: 78 });
  const fetchImpl = async () => {
    calls += 1;
    return new Response(JSON.stringify({ output_text: JSON.stringify(estimate) }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const app = await buildApp({ config, repository, fetchImpl, logger: false });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const headers = { authorization: `Bearer ${paired.json().token}` };
  await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "一个苹果" } });
  const cached = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "一个苹果" } });
  assert.equal(cached.json().cached, true);
  assert.equal(calls, 1);
  const clear = await app.inject({ method: "DELETE", url: "/v1/ai/cache", headers });
  assert.equal(clear.statusCode, 200);
  assert.ok(clear.json().analysesCleared >= 1);
  const again = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "一个苹果" } });
  assert.equal(again.json().cached, false);
  assert.equal(calls, 2);
  await app.close();
});

test("未认证访问数据权利接口返回 401", async () => {
  const app = await buildApp({ config, repository: new MemoryRepository(), logger: false });
  const devices = await app.inject({ method: "GET", url: "/v1/devices" });
  assert.equal(devices.statusCode, 401);
  const data = await app.inject({ method: "DELETE", url: "/v1/data" });
  assert.equal(data.statusCode, 401);
  const cache = await app.inject({ method: "DELETE", url: "/v1/ai/cache" });
  assert.equal(cache.statusCode, 401);
  await app.close();
});

// 回归（评审 #1）：wipe 只重置 user_states 而非 DELETE（getState 假设该用户恒有一行）。
// 旧 token 已撤销 → 须重新配对才可访问；重配对后 GET /v1/sync 应返回空态而非 500。
test("删除数据后旧 token 失效，重新配对可正常回到空态（不 500）", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config, repository, logger: false });
  const { headersFirst } = await pairTwoDevices(app);

  // 落地一份状态再删除全部。
  await app.inject({ method: "PUT", url: "/v1/sync", headers: headersFirst, payload: { baseVersion: 0, state: { profile: { weight: 73 } } } });
  const wipe = await app.inject({ method: "DELETE", url: "/v1/data", headers: headersFirst });
  assert.equal(wipe.statusCode, 200);

  // 旧 token 失效。
  const denied = await app.inject({ method: "GET", url: "/v1/sync", headers: headersFirst });
  assert.equal(denied.statusCode, 401);

  // 重新配对（新 token）→ GET /v1/sync 应返回空态（version 0, state {}），不崩溃。
  const repar = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse", deviceName: "测试 iPhone" } });
  assert.equal(repar.statusCode, 201);
  const headers = { authorization: `Bearer ${repar.json().token}` };
  const after = await app.inject({ method: "GET", url: "/v1/sync", headers });
  assert.equal(after.statusCode, 200);
  assert.equal(after.json().version, 0);
  assert.deepEqual(after.json().state, {});
  await app.close();
});

test("服务端允许撤销当前设备（API 契约宽松；UI 层禁用防自锁）", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config, repository, logger: false });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const headers = { authorization: `Bearer ${paired.json().token}` };
  const listed = await app.inject({ method: "GET", url: "/v1/devices", headers });
  const current = listed.json().devices.find((d) => d.current === true);
  const revoke = await app.inject({ method: "POST", url: `/v1/devices/${current.id}/revoke`, headers });
  assert.equal(revoke.statusCode, 200);
  const denied = await app.inject({ method: "GET", url: "/v1/sync", headers });
  assert.equal(denied.statusCode, 401);
  await app.close();
});

test("F1-06 GET /v1/ai/status 未认证 401", async () => {
  const app = await buildApp({ config, repository: new MemoryRepository(), logger: false });
  const response = await app.inject({ method: "GET", url: "/v1/ai/status" });
  assert.equal(response.statusCode, 401);
  await app.close();
});

test("F1-06 GET /v1/ai/status 无密钥 configured=false 且不消耗额度", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: { ...config, aiKey: "" }, repository, logger: false });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const headers = { authorization: `Bearer ${paired.json().token}` };
  const response = await app.inject({ method: "GET", url: "/v1/ai/status", headers });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { configured: false, remaining: 0, dailyLimit: 100 });
  const again = await app.inject({ method: "GET", url: "/v1/ai/status", headers });
  assert.deepEqual(again.json(), { configured: false, remaining: 0, dailyLimit: 100 });
  assert.equal(repository.usage.size, 0);
  await app.close();
});

test("F1-06 GET /v1/ai/status peek 不增加计数，consume 后 remaining 下降", async () => {
  const repository = new MemoryRepository();
  const estimate = aiEstimate("米饭", { name: "熟米饭", grams: 100, carbs: 25, protein: 2.6, fat: 0.3, kcal: 116 });
  const fetchImpl = async () => new Response(JSON.stringify({ output_text: JSON.stringify(estimate) }), { status: 200, headers: { "content-type": "application/json" } });
  const app = await buildApp({ config: { ...config, aiDailyLimit: 8 }, repository, fetchImpl, logger: false });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const headers = { authorization: `Bearer ${paired.json().token}` };
  const before = await app.inject({ method: "GET", url: "/v1/ai/status", headers });
  assert.equal(before.statusCode, 200);
  assert.deepEqual(before.json(), { configured: true, remaining: 8, dailyLimit: 8 });
  const peeked = await app.inject({ method: "GET", url: "/v1/ai/status", headers });
  assert.equal(peeked.json().remaining, 8);
  const analyzed = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "100克米饭" } });
  assert.equal(analyzed.statusCode, 200);
  assert.equal(analyzed.json().quota.remaining, 7);
  const after = await app.inject({ method: "GET", url: "/v1/ai/status", headers });
  assert.equal(after.json().remaining, 7);
  await app.close();
});

test("F1-06 缓存命中带 remaining 且不消耗额度", async () => {
  const repository = new MemoryRepository();
  let calls = 0;
  const estimate = aiEstimate("苹果", { name: "苹果", grams: 150, carbs: 21, protein: 0.4, fat: 0.3, kcal: 78 });
  const fetchImpl = async () => {
    calls += 1;
    return new Response(JSON.stringify({ output_text: JSON.stringify(estimate) }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const app = await buildApp({ config: { ...config, aiDailyLimit: 8 }, repository, fetchImpl, logger: false });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const headers = { authorization: `Bearer ${paired.json().token}` };
  const first = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "一个苹果" } });
  assert.equal(first.json().cached, false);
  assert.equal(first.json().quota.remaining, 7);
  const cached = await app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers, payload: { description: "一个苹果" } });
  assert.equal(cached.json().cached, true);
  assert.equal(cached.json().quota.remaining, 7);
  assert.equal(calls, 1);
  const status = await app.inject({ method: "GET", url: "/v1/ai/status", headers });
  assert.equal(status.json().remaining, 7);
  await app.close();
});

test("AI 上游错误不会泄露给客户端", async () => {
  const app = await buildApp({
    config,
    repository: new MemoryRepository(),
    logger: false,
    fetchImpl: async () => new Response(JSON.stringify({ error: { message: "secret upstream detail" } }), {
      status: 500,
      headers: { "content-type": "application/json" },
    }),
  });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const response = await app.inject({
    method: "POST",
    url: "/v1/ai/analyze-food",
    headers: { authorization: `Bearer ${paired.json().token}` },
    payload: { description: "一碗饭" },
  });
  assert.equal(response.statusCode, 502);
  assert.deepEqual(response.json(), { error: "AI 服务暂时不可用，请稍后重试" });
  await app.close();
});

test("Web 跨域 OPTIONS 预检返回 204 与 CORS 响应头且不拦截 401", async () => {
  const app = await buildApp({ config, repository: new MemoryRepository(), logger: false });
  const preflightSync = await app.inject({
    method: "OPTIONS",
    url: "/v1/sync",
    headers: {
      origin: "https://diet.example.com",
      "access-control-request-method": "PUT",
      "access-control-request-headers": "authorization,content-type",
    },
  });
  assert.equal(preflightSync.statusCode, 204);
  assert.equal(preflightSync.headers["access-control-allow-origin"], "*");
  assert.match(preflightSync.headers["access-control-allow-methods"], /DELETE/);
  assert.match(preflightSync.headers["access-control-allow-headers"], /Authorization/);

  const pairQuery = await app.inject({
    method: "POST",
    url: "/v1/auth/pair?from=web",
    payload: { pairingCode: "correct-horse" },
  });
  assert.equal(pairQuery.statusCode, 201);
  assert.equal(pairQuery.headers["access-control-allow-origin"], "*");
  await app.close();
});

test("AI 上游返回非 JSON 502 HTML 时仍安全返回 502", async () => {
  const app = await buildApp({
    config,
    repository: new MemoryRepository(),
    logger: false,
    fetchImpl: async () => new Response("<html>502 Bad Gateway</html>", {
      status: 502,
      headers: { "content-type": "text/html" },
    }),
  });
  const paired = await app.inject({ method: "POST", url: "/v1/auth/pair", payload: { pairingCode: "correct-horse" } });
  const response = await app.inject({
    method: "POST",
    url: "/v1/ai/analyze-food",
    headers: { authorization: `Bearer ${paired.json().token}` },
    payload: { description: "一碗饭" },
  });
  assert.equal(response.statusCode, 502);
  assert.deepEqual(response.json(), { error: "AI 服务暂时不可用，请稍后重试" });
  await app.close();
});

test("TRUST_PROXY 字符串安全解析且可直接启动 Fastify", async () => {
  assert.equal(parseTrustProxy(undefined), false);
  assert.equal(parseTrustProxy(""), false);
  assert.equal(parseTrustProxy("false"), false);
  assert.equal(parseTrustProxy("FALSE"), false);
  assert.equal(parseTrustProxy("0"), false);
  assert.equal(parseTrustProxy("true"), true);
  assert.equal(parseTrustProxy("TRUE"), true);
  assert.equal(parseTrustProxy("1"), 1);
  assert.equal(parseTrustProxy("2"), 2);
  assert.equal(parseTrustProxy("127.0.0.1,172.18.0.1"), "127.0.0.1,172.18.0.1");
  assert.throws(() => parseTrustProxy(-1), /TRUST_PROXY 无效/);

  for (const raw of ["true", "false", "1"]) {
    const parsed = readConfig({ TRUST_PROXY: raw });
    const app = await buildApp({ config: { ...config, trustProxy: parsed.trustProxy }, repository: new MemoryRepository(), logger: false });
    if (raw === "1") {
      let seenIP = "";
      app.get("/test-ip", async (req) => {
        seenIP = req.ip;
        return { ip: req.ip };
      });
      await app.inject({ method: "GET", url: "/test-ip", headers: { "x-forwarded-for": "203.0.113.9" } });
      assert.equal(seenIP, "203.0.113.9");
    }
    await app.close();
  }
});

test("并发相同 AI 识餐请求在内存中合并，只调一次上游且只扣一次额度", async () => {
  const repository = new MemoryRepository();
  let calls = 0;
  let releaseRequest;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const blocked = new Promise((resolve) => { releaseRequest = resolve; });
  const estimate = aiEstimate("苹果", { name: "苹果", grams: 150, carbs: 21, protein: 0.4, fat: 0.3, kcal: 78 });
  const app = await buildApp({
    config: { ...config, aiDailyLimit: 5, aiMaxConcurrent: 1 },
    repository,
    logger: false,
    fetchImpl: async () => {
      calls += 1;
      markStarted();
      await blocked;
      return new Response(JSON.stringify({ output_text: JSON.stringify(estimate) }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  const { headersFirst, headersSecond } = await pairTwoDevices(app);
  const firstReq = app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers: headersFirst, payload: { description: "一个苹果" } });
  await started;
  const secondReq = app.inject({ method: "POST", url: "/v1/ai/analyze-food", headers: headersSecond, payload: { description: "一个苹果" } });
  releaseRequest();
  const [first, second] = await Promise.all([firstReq, secondReq]);
  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.equal(calls, 1);
  assert.equal(first.json().cached, false);
  assert.equal(second.json().cached, true);
  assert.equal(first.json().quota.remaining, 4);
  assert.equal(second.json().quota.remaining, 4);
  assert.equal(first.json().estimate.name, "苹果");
  assert.equal(second.json().estimate.name, "苹果");
  await app.close();
});

test("HTTP 客户端断开连接时中止上游 AI 请求并释放并发槽位", async () => {
  const repository = new MemoryRepository();
  let upstreamAborted = false;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const estimate = aiEstimate("香蕉", { name: "香蕉", grams: 100, carbs: 22, protein: 1.1, fat: 0.3, kcal: 89 });
  let callIndex = 0;

  const app = await buildApp({
    config: { ...config, aiMaxConcurrent: 1 },
    repository,
    logger: false,
    fetchImpl: async (_url, options) => {
      callIndex += 1;
      if (callIndex === 1) {
        markStarted();
        return new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () => {
            upstreamAborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          }, { once: true });
        });
      }
      assert.equal(options.signal.aborted, false);
      return new Response(JSON.stringify({ output_text: JSON.stringify(estimate) }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });

  const baseURL = await app.listen({ host: "127.0.0.1", port: 0 });
  try {
    const pairRes = await fetch(`${baseURL}/v1/auth/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pairingCode: "correct-horse" }),
    });
    const { token } = await pairRes.json();

    const ac = new AbortController();
    const firstFetch = fetch(`${baseURL}/v1/ai/analyze-food`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ description: "一根香蕉" }),
      signal: ac.signal,
    }).catch((err) => err);

    await started;
    ac.abort();
    const err = await firstFetch;
    assert.equal(err.name, "AbortError");

    // 等待服务端观察断开并释放并发槽位
    for (let i = 0; i < 20 && !upstreamAborted; i += 1) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(upstreamAborted, true);

    // 紧接着发起第二个正常 HTTP 请求应正常走通且不被误中止
    const secondRes = await fetch(`${baseURL}/v1/ai/analyze-food`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ description: "另一根香蕉" }),
    });
    assert.equal(secondRes.status, 200);
    const secondBody = await secondRes.json();
    assert.equal(secondBody.estimate.name, "香蕉");
  } finally {
    await app.close();
  }
});

test("analyzeFood 将外部 signal 与 50s 超时信号组合传给 fetchImpl", async () => {
  const controller = new AbortController();
  let seenSignal;
  await assert.rejects(
    analyzeFood({
      description: "测试",
      apiKey: "k",
      model: "m",
      signal: controller.signal,
      fetchImpl: async (_url, opts) => {
        seenSignal = opts.signal;
        assert.equal(seenSignal.aborted, false);
        controller.abort();
        assert.equal(seenSignal.aborted, true);
        throw new DOMException("Aborted", "AbortError");
      },
    }),
    /Aborted/,
  );
  assert.ok(seenSignal instanceof AbortSignal);
});
