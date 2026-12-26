/// <reference types="jest" />
import { DEFAULT_PROFILE } from "@diet/domain";
import { SERVER_URL_KEY, STATE_KEY, WEB_STATE_KEY, jsonStore, tokenStore } from "../api/persist";
import * as ServerAPI from "../api/serverClient";
import { useMealStore } from "../store/mealStore";

// ---- mock 持久化层（工厂内联 jest.fn，避免模块级 mock* 常量 TDZ）----
jest.mock("../api/persist", () => ({
  TOKEN_KEY: "meal-meter-device-token",
  SERVER_URL_KEY: "meal-meter-server-url",
  STATE_KEY: "meal-meter-native-state-v1",
  WEB_STATE_KEY: "meal-meter-state-v1",
  IOS_TIP_KEY: "meal-meter-ios-tip",
  jsonStore: { read: jest.fn(), write: jest.fn(), remove: jest.fn() },
  tokenStore: { read: jest.fn(), save: jest.fn(), delete: jest.fn() },
}));

// ---- mock serverClient（mealStore 顶层 import，避免原生模块加载）----
jest.mock("../api/serverClient", () => {
  class ServerAPIError extends Error {
    code: string;
    envelope: unknown;
    constructor(message: string, code = "server", envelope?: unknown) {
      super(message);
      this.code = code;
      this.envelope = envelope;
    }
    static notPaired() {
      return new ServerAPIError("尚未配对服务器", "notPaired");
    }
    static invalidURL() {
      return new ServerAPIError("无效的服务器地址", "invalidURL");
    }
    static server(message: string) {
      return new ServerAPIError(message, "server");
    }
    static conflict(envelope: unknown) {
      return new ServerAPIError("同步版本冲突", "conflict", envelope);
    }
  }
  return {
    ServerAPIError,
    pair: jest.fn(),
    fetchState: jest.fn(),
    pushState: jest.fn(),
    disconnect: jest.fn(),
    isPaired: jest.fn(),
    analyze: jest.fn(),
  };
});

const mockJsonStore = jsonStore as unknown as { read: jest.Mock; write: jest.Mock; remove: jest.Mock };
const mockTokenStore = tokenStore as unknown as { read: jest.Mock; save: jest.Mock; delete: jest.Mock };

const SERVER = "https://server.test";
const RICE_ENTRY = { id: "rice-1", dateKey: "2026-08-16", mealID: "lunch", foodName: "熟米饭", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } };

// native canonical SavedState（kind native）。
const nativeRaw = JSON.stringify({
  profile: DEFAULT_PROFILE,
  entries: [RICE_ENTRY],
  customFoods: [],
  dayTypes: {},
  deletedEntryIDs: [],
  deletedFoodIDs: [],
});

// 旧 Web 形状（kind web）：{profile, logs, metas, customFoods}。
const webRaw = JSON.stringify({
  profile: DEFAULT_PROFILE,
  logs: {
    "2026-08-16": { lunch: [{ id: "w1", name: "熟米饭", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } }] },
  },
  metas: {},
  customFoods: [],
});

const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.setState(initialMealState, true);
}

async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("hydrate", () => {
  beforeEach(() => {
    resetStore();
    jest.clearAllMocks();
    mockJsonStore.read.mockResolvedValue(null);
    mockJsonStore.write.mockResolvedValue(undefined);
    mockTokenStore.read.mockResolvedValue(null);
  });

  afterEach(async () => {
    await flush();
  });

  test("磁盘有 STATE_KEY → 恢复 entries、hydrated true、未配对 syncState local", async () => {
    mockJsonStore.read.mockImplementation((key: string) =>
      key === STATE_KEY ? Promise.resolve(nativeRaw) : Promise.resolve(null),
    );
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().hydrated).toBe(true);
    expect(useMealStore.getState().entries.some((e) => e.foodName === "熟米饭")).toBe(true);
    expect(useMealStore.getState().syncState).toBe("local");
  });

  test("有 STATE_KEY + token + serverURL → syncState synced", async () => {
    mockJsonStore.read.mockImplementation((key: string) =>
      key === STATE_KEY ? Promise.resolve(nativeRaw) : key === SERVER_URL_KEY ? Promise.resolve(SERVER) : Promise.resolve(null),
    );
    mockTokenStore.read.mockResolvedValue("token");
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().serverURL).toBe(SERVER);
    expect(useMealStore.getState().syncState).toBe("synced");
  });

  test("STATE_KEY 损坏 JSON → 默认数据 + hydrated true（不 throw）", async () => {
    mockJsonStore.read.mockImplementation((key: string) =>
      key === STATE_KEY ? Promise.resolve("{ not json !!") : Promise.resolve(null),
    );
    await expect(useMealStore.getState().hydrate()).resolves.toBeUndefined();
    expect(useMealStore.getState().hydrated).toBe(true);
    expect(useMealStore.getState().entries).toHaveLength(0);
  });

  test("存储读取 reject → 仍 hydrated true、默认数据（硬化护栏）", async () => {
    mockJsonStore.read.mockRejectedValue(new Error("storage down"));
    await expect(useMealStore.getState().hydrate()).resolves.toBeUndefined();
    expect(useMealStore.getState().hydrated).toBe(true);
    expect(useMealStore.getState().entries).toHaveLength(0);
    expect(useMealStore.getState().serverURL).toBe("");
  });

  test("token 读取失败但 STATE_KEY 成功 → 仍恢复条目、不视为已配对", async () => {
    mockJsonStore.read.mockImplementation((key: string) =>
      key === STATE_KEY ? Promise.resolve(nativeRaw) : key === SERVER_URL_KEY ? Promise.resolve(SERVER) : Promise.resolve(null),
    );
    mockTokenStore.read.mockRejectedValue(new Error("keychain unavailable"));
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().hydrated).toBe(true);
    expect(useMealStore.getState().entries.some((e) => e.foodName === "熟米饭")).toBe(true);
    // token 读取失败 → 不视为已配对
    expect(useMealStore.getState().syncState).toBe("local");
    expect(useMealStore.getState().serverURL).toBe("");
  });

  test("无 STATE_KEY 有 WEB_STATE_KEY → web 迁移 applyState 并写回 canonical", async () => {
    mockJsonStore.read.mockImplementation((key: string) =>
      key === WEB_STATE_KEY ? Promise.resolve(webRaw) : Promise.resolve(null),
    );
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().hydrated).toBe(true);
    expect(useMealStore.getState().entries.some((e) => e.foodName === "熟米饭")).toBe(true);
    // 迁移后显式 enqueuePersist 写回 canonical（subscribe 的 isSameState 早退不触发该路径）。
    await flush();
    expect(mockJsonStore.write).toHaveBeenCalledWith(STATE_KEY, expect.stringContaining("熟米饭"));
  });

  test("旧 STATE_KEY 缺 setupCompleted → grandfather 为已完成", async () => {
    mockJsonStore.read.mockImplementation((key: string) =>
      key === STATE_KEY ? Promise.resolve(nativeRaw) : Promise.resolve(null),
    );
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().setupCompleted).toBe(true);
    expect(useMealStore.getState().trainingDaysPerWeek).toBeNull();
  });

  test("无 STATE_KEY 的全新设备保持未完成", async () => {
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().hydrated).toBe(true);
    expect(useMealStore.getState().setupCompleted).toBe(false);
  });

  test("旧 STATE_KEY 缺 favorites/portions → 空 map", async () => {
    mockJsonStore.read.mockImplementation((key: string) =>
      key === STATE_KEY ? Promise.resolve(nativeRaw) : Promise.resolve(null),
    );
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().favorites).toEqual({});
    expect(useMealStore.getState().defaultPortions).toEqual({});
  });

  test("旧 STATE_KEY 缺 templates → 空数组", async () => {
    mockJsonStore.read.mockImplementation((key: string) =>
      key === STATE_KEY ? Promise.resolve(nativeRaw) : Promise.resolve(null),
    );
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().templates).toEqual([]);
    expect(useMealStore.getState().deletedTemplateIDs).toEqual([]);
  });

  test("旧 STATE_KEY 缺 reminderPrefs → 全关", async () => {
    mockJsonStore.read.mockImplementation((key: string) =>
      key === STATE_KEY ? Promise.resolve(nativeRaw) : Promise.resolve(null),
    );
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().reminderPrefs.mealEnabled.breakfast).toBe(false);
    expect(useMealStore.getState().reminderPrefs.quietHours.enabled).toBe(true);
  });
});
