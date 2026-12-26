/// <reference types="jest" />
import { act } from "@testing-library/react-native";
import { DEFAULT_PROFILE, DEFAULT_REMINDER_PREFS, freezeDayTarget, planLabelFor, targetsFor } from "@diet/domain";
import { SERVER_URL_KEY, STATE_KEY, jsonStore, tokenStore } from "../api/persist";
import * as ServerAPI from "../api/serverClient";
import { activePlanLabel, copySourcesFor, dailyTarget, daySummaryFor, effectiveDayType, effectiveSituation, mealsForDate, resetMealStoreForTests, templatesFor, upcomingFiresFromStore, useMealStore, weekSummaryFor } from "../store/mealStore";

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

// ---- mock serverClient（ServerAPIError 内联定义，其余 jest.fn）----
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
    static aborted() {
      return new ServerAPIError("已取消", "aborted");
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
    listDevices: jest.fn(),
    revokeDevice: jest.fn(),
    deleteServerData: jest.fn(),
    clearAiCache: jest.fn(),
  };
});

// 经导入拿 mock 实例（jest.mock 已 hoist，导入即 mock 模块）。
const mockJsonStore = jsonStore as unknown as { read: jest.Mock; write: jest.Mock; remove: jest.Mock };
const mockTokenStore = tokenStore as unknown as { read: jest.Mock; save: jest.Mock; delete: jest.Mock };
const mockFetchState = ServerAPI.fetchState as jest.Mock;
const mockPushState = ServerAPI.pushState as jest.Mock;

const RICE = { id: "rice", name: "熟米饭", category: "主食", per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } };
const SERVER = "https://server.test";

// 模块级单例 store：每例前恢复初始状态（actions 一并恢复，replace=true）。
const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.getState().clearLogFeedback();
  useMealStore.setState(initialMealState, true);
}

afterEach(() => {
  useMealStore.getState().clearLogFeedback();
});

// 排空串行写盘链（多轮微任务 + 一个 macrotask）。
async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("保存/同步状态机", () => {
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

  test("配对 + synced 下 addFood → syncState 置 dirty", () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    expect(useMealStore.getState().syncState).toBe("dirty");
  });

  test("未配对 addFood → 保持 local（无远端可同步）", () => {
    useMealStore.setState({ hydrated: true, serverURL: "", syncState: "local" });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    expect(useMealStore.getState().syncState).toBe("local");
  });

  test("syncing 中 addFood → 保持 syncing（交给 syncNow 收尾判定）", () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "syncing" });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    expect(useMealStore.getState().syncState).toBe("syncing");
  });

  test("写盘失败 → persistState error 且 persistMessage 含原因", async () => {
    useMealStore.setState({ hydrated: true });
    // 只有 STATE_KEY 写失败（SERVER_URL 写失败是另一路径，不影响本断言）。
    mockJsonStore.write.mockImplementation((key: string) =>
      key === STATE_KEY ? Promise.reject(new Error("disk full")) : Promise.resolve(),
    );
    useMealStore.getState().addFood(RICE, 100, "lunch");
    await flush();
    expect(useMealStore.getState().persistState).toBe("error");
    expect(useMealStore.getState().persistMessage).toContain("disk full");
  });

  test("retryPersist 从 error 恢复 saved", async () => {
    useMealStore.setState({ hydrated: true });
    mockJsonStore.write.mockImplementation((key: string) =>
      key === STATE_KEY ? Promise.reject(new Error("disk full")) : Promise.resolve(),
    );
    useMealStore.getState().addFood(RICE, 100, "lunch");
    await flush();
    expect(useMealStore.getState().persistState).toBe("error");

    mockJsonStore.write.mockResolvedValue(undefined);
    await useMealStore.getState().retryPersist();
    expect(useMealStore.getState().persistState).toBe("saved");
  });

  test("syncNow 正常 → synced", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "dirty" });
    mockTokenStore.read.mockResolvedValue("token");
    mockFetchState.mockResolvedValue({ version: 1, state: null, updatedAt: null });
    mockPushState.mockResolvedValue({ version: 2, state: null, updatedAt: null });
    await useMealStore.getState().syncNow();
    expect(useMealStore.getState().syncState).toBe("synced");
  });

  test("syncNow 远端有额外数据、本地无改动 → 不误判 dirty", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    mockTokenStore.read.mockResolvedValue("token");
    mockFetchState.mockResolvedValue({
      version: 1,
      state: {
        profile: useMealStore.getState().profile,
        entries: [{ id: "remote-1", dateKey: "2026-08-16", mealID: "lunch", foodName: "清蒸鲈鱼", grams: 200, per100: { carbs: 0, protein: 20, fat: 5, kcal: 125 } }],
        customFoods: [],
        dayTypes: {},
        deletedEntryIDs: [],
        deletedFoodIDs: [],
      },
      updatedAt: null,
    });
    mockPushState.mockResolvedValue({ version: 2, state: null, updatedAt: null });
    await useMealStore.getState().syncNow();
    expect(useMealStore.getState().syncState).toBe("synced");
    expect(useMealStore.getState().entries.some((entry) => entry.id === "remote-1")).toBe(true);
  });

  test("syncNow push 在途时有本地 addFood → 保持 dirty 且条目保留", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    mockTokenStore.read.mockResolvedValue("token");
    mockFetchState.mockResolvedValue({ version: 1, state: null, updatedAt: null });
    mockPushState.mockImplementation(async () => {
      // push 在途（pushState 尚未返回）时用户加餐 → 该餐不包含在已推送的 merged 里。
      useMealStore.getState().addFood(RICE, 100, "lunch");
      return { version: 2, state: null, updatedAt: null };
    });
    await useMealStore.getState().syncNow();
    expect(useMealStore.getState().syncState).toBe("dirty");
    expect(useMealStore.getState().entries.some((entry) => entry.foodName === "熟米饭")).toBe(true);
  });

  test("syncNow push 失败 → syncState error 并 rethrow", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    mockTokenStore.read.mockResolvedValue("token");
    mockFetchState.mockResolvedValue({ version: 1, state: null, updatedAt: null });
    mockPushState.mockRejectedValue(new Error("network"));
    await expect(useMealStore.getState().syncNow()).rejects.toThrow("network");
    expect(useMealStore.getState().syncState).toBe("error");
  });

  test("no-op 编辑（同值 setDayType）不卡在 saving，也不额外标 dirty", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    // 第一次 setDayType 是真实变化 → saving → 落盘后 saved
    useMealStore.getState().setDayType("rest");
    await flush();
    expect(useMealStore.getState().persistState).toBe("saved");

    // 同值 no-op：数据无语义变化，不得标 saving（否则 subscribe 早退不写盘 → 永远卡 saving）
    useMealStore.getState().setDayType("rest");
    expect(useMealStore.getState().persistState).toBe("saved");
    // 不得因 no-op 额外翻转 syncState（保持第一次真实编辑的 dirty）
    expect(useMealStore.getState().syncState).toBe("dirty");
  });

  test("disconnectServer 清除 serverURL，断开后编辑保持 local 不误标 dirty", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    await useMealStore.getState().disconnectServer();
    expect(useMealStore.getState().serverURL).toBe("");
    expect(useMealStore.getState().syncState).toBe("local");

    useMealStore.getState().addFood(RICE, 100, "lunch");
    // 无 token 也无 serverURL → 不得显示「有更改待同步」
    expect(useMealStore.getState().syncState).toBe("local");
  });

  test("syncNow 409 冲突重试最多 3 次：第 3 次重试成功合并并置 synced", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "dirty" });
    mockTokenStore.read.mockResolvedValue("token");
    mockFetchState.mockResolvedValue({ version: 1, state: null, updatedAt: null });
    const conflictState = (id: string) => ({
      profile: DEFAULT_PROFILE,
      entries: [{ id, dateKey: "2026-08-16", mealID: "lunch", foodName: "熟米饭", grams: 100, per100: RICE.per100 }],
      customFoods: [],
      dayTypes: {},
      dayTargets: {},
      deletedEntryIDs: [],
      deletedFoodIDs: [],
    });
    mockPushState
      .mockRejectedValueOnce((ServerAPI.ServerAPIError as unknown as { conflict: (e: unknown) => Error }).conflict({ version: 2, state: conflictState("c-1"), updatedAt: null }))
      .mockRejectedValueOnce((ServerAPI.ServerAPIError as unknown as { conflict: (e: unknown) => Error }).conflict({ version: 3, state: conflictState("c-2"), updatedAt: null }))
      .mockRejectedValueOnce((ServerAPI.ServerAPIError as unknown as { conflict: (e: unknown) => Error }).conflict({ version: 4, state: conflictState("c-3"), updatedAt: null }))
      .mockResolvedValueOnce({ version: 5, state: null, updatedAt: null });

    await useMealStore.getState().syncNow();
    expect(mockPushState).toHaveBeenCalledTimes(4);
    expect(useMealStore.getState().syncState).toBe("synced");
    expect(useMealStore.getState().entries.map((e) => e.id).sort()).toEqual(["c-1", "c-2", "c-3"]);
  });

  test("syncNow 连续 4 次 409 超出重试上限 → syncState error 并 rethrow", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "dirty" });
    mockTokenStore.read.mockResolvedValue("token");
    mockFetchState.mockResolvedValue({ version: 1, state: null, updatedAt: null });
    const conflictErr = (version: number) =>
      (ServerAPI.ServerAPIError as unknown as { conflict: (e: unknown) => Error }).conflict({ version, state: null, updatedAt: null });
    mockPushState
      .mockRejectedValueOnce(conflictErr(2))
      .mockRejectedValueOnce(conflictErr(3))
      .mockRejectedValueOnce(conflictErr(4))
      .mockRejectedValueOnce(conflictErr(5));

    await expect(useMealStore.getState().syncNow()).rejects.toThrow("同步版本冲突");
    expect(mockPushState).toHaveBeenCalledTimes(4);
    expect(useMealStore.getState().syncState).toBe("error");
  });

  test("syncNow 在途被 disconnectServer / wipeAllData / importState 使 epoch 失效后不复活数据也不置 error", async () => {
    const remotePayload = {
      version: 2,
      state: {
        profile: DEFAULT_PROFILE,
        entries: [{ id: "ghost-1", dateKey: "2026-08-16", mealID: "lunch", foodName: "幽灵餐", grams: 100, per100: RICE.per100 }],
        customFoods: [],
        dayTypes: {},
        dayTargets: {},
        deletedEntryIDs: [],
        deletedFoodIDs: [],
      },
      updatedAt: null,
    };

    // 1. disconnectServer
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "dirty" });
    mockTokenStore.read.mockResolvedValue("token");
    let resolveFetch!: (v: unknown) => void;
    mockFetchState.mockImplementationOnce(() => new Promise((r) => { resolveFetch = r; }));
    const sync1 = useMealStore.getState().syncNow();
    await Promise.resolve();
    await useMealStore.getState().disconnectServer();
    resolveFetch(remotePayload);
    await expect(sync1).resolves.toBeUndefined();
    expect(useMealStore.getState().entries).toHaveLength(0);
    expect(useMealStore.getState().syncState).toBe("local");

    // 2. importState (serverURL 仍在)
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    let resolveFetch2!: (v: unknown) => void;
    mockFetchState.mockImplementationOnce(() => new Promise((r) => { resolveFetch2 = r; }));
    const sync2 = useMealStore.getState().syncNow();
    await Promise.resolve();
    const backup = JSON.stringify({
      profile: DEFAULT_PROFILE,
      entries: [{ id: "imp-1", dateKey: "2026-08-16", mealID: "breakfast", foodName: "导入餐", grams: 100, per100: RICE.per100 }],
    });
    expect(useMealStore.getState().importState(backup)).toEqual({ ok: true });
    resolveFetch2(remotePayload);
    await expect(sync2).resolves.toBeUndefined();
    expect(useMealStore.getState().entries.map((e) => e.id)).toEqual(["imp-1"]);
    expect(useMealStore.getState().syncState).toBe("dirty");

    // 3. wipeAllData
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "dirty" });
    (ServerAPI.deleteServerData as jest.Mock).mockResolvedValue({ states: 1, analyses: 0, usage: 0, devicesRevoked: 1 });
    let resolveFetch3!: (v: unknown) => void;
    mockFetchState.mockImplementationOnce(() => new Promise((r) => { resolveFetch3 = r; }));
    const sync3 = useMealStore.getState().syncNow();
    await Promise.resolve();
    await useMealStore.getState().wipeAllData();
    resolveFetch3(remotePayload);
    await expect(sync3).resolves.toBeUndefined();
    expect(useMealStore.getState().entries).toHaveLength(0);
    expect(useMealStore.getState().syncState).toBe("local");
  });

  test("wipeAllData 排空在途写盘链后再 remove STATE_KEY，防止旧写回填磁盘", async () => {
    useMealStore.setState({ hydrated: true, selectedDate: "2026-08-16" });
    let finishWrite!: () => void;
    const writeStarted = new Promise<void>((resolveStarted) => {
      mockJsonStore.write.mockImplementation((key: string) => {
        if (key === STATE_KEY) {
          resolveStarted();
          return new Promise<void>((resolveWrite) => { finishWrite = resolveWrite; });
        }
        return Promise.resolve();
      });
    });

    useMealStore.getState().addFood(RICE, 100, "lunch");
    await writeStarted;
    const wipePromise = useMealStore.getState().wipeAllData();
    await Promise.resolve();
    expect(mockJsonStore.remove).not.toHaveBeenCalledWith(STATE_KEY);

    finishWrite();
    await wipePromise;
    expect(mockJsonStore.remove).toHaveBeenCalledWith(STATE_KEY);
    const stateWrites = mockJsonStore.write.mock.calls.filter(([key]) => key === STATE_KEY);
    expect(stateWrites).toHaveLength(1);
    const lastWriteOrder = mockJsonStore.write.mock.invocationCallOrder.at(-1) ?? 0;
    const removeStateIndex = mockJsonStore.remove.mock.calls.findIndex(([key]) => key === STATE_KEY);
    const removeOrder = mockJsonStore.remove.mock.invocationCallOrder[removeStateIndex] ?? 0;
    expect(removeOrder).toBeGreaterThan(lastWriteOrder);
  });

  test("addFood 拦截 grams <= 0、NaN 与空白食物名", () => {
    useMealStore.setState({ hydrated: true, selectedDate: "2026-08-16", persistState: "saved" });
    useMealStore.getState().addFood(RICE, 0, "lunch");
    useMealStore.getState().addFood(RICE, -50, "lunch");
    useMealStore.getState().addFood(RICE, Number.NaN, "lunch");
    useMealStore.getState().addFood({ ...RICE, name: "   " }, 100, "lunch");
    expect(useMealStore.getState().entries).toHaveLength(0);
    expect(useMealStore.getState().dayTargets["2026-08-16"]).toBeUndefined();
    expect(useMealStore.getState().persistState).toBe("saved");
  });

  test("resetMealStoreForTests 清理残留定时器，避免跨测试触发", () => {
    jest.useFakeTimers();
    try {
      useMealStore.setState({ hydrated: true, selectedDate: "2026-08-16" });
      useMealStore.getState().addFood(RICE, 100, "lunch");
      const id = useMealStore.getState().entries[0].id;
      useMealStore.getState().removeEntry(id);
      expect(useMealStore.getState().lastFeedback).not.toBeNull();
      expect(useMealStore.getState().lastRemoved).not.toBeNull();

      resetMealStoreForTests();
      jest.advanceTimersByTime(10_000);
      expect(useMealStore.getState().lastFeedback).not.toBeNull();
      expect(useMealStore.getState().lastRemoved).not.toBeNull();
    } finally {
      useMealStore.getState().clearLogFeedback();
      useMealStore.getState().clearUndo();
      jest.useRealTimers();
    }
  });
});

describe("F0-05 每日目标冻结", () => {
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

  const today = "2026-08-16";

  test("addFood 在无记录天首次创建快照", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    const snap = useMealStore.getState().dayTargets[today];
    expect(snap).toBeDefined();
    expect(snap!.dayType).toBe("training");
    expect(snap!.target).toEqual(targetsFor(useMealStore.getState().profile, "training"));
    expect(snap!.planLabel).toBe(planLabelFor(useMealStore.getState().profile));
    expect(snap!.weight).toBe(73);
    expect(snap!.timing).toBe(DEFAULT_PROFILE.timing);
  });

  test("二次 addFood 不覆盖已冻结快照（改体重后仍保持原值）", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    const first = useMealStore.getState().dayTargets[today];
    useMealStore.getState().updateProfile("weight", 80);
    useMealStore.getState().addFood(RICE, 200, "dinner");
    expect(useMealStore.getState().dayTargets[today]).toEqual(first);
    expect(useMealStore.getState().dayTargets[today]!.weight).toBe(73); // 冻结值未变
  });

  test("旧数据天（有记录但无快照）addFood 不冻结", () => {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      entries: [{ id: "e-old", dateKey: today, mealID: "lunch", foodName: "旧餐", grams: 100, per100: { carbs: 1, protein: 1, fat: 1, kcal: 1 } }],
    });
    useMealStore.getState().addFood(RICE, 100, "dinner");
    expect(useMealStore.getState().dayTargets[today]).toBeUndefined();
  });

  test("冻结后 updateProfile 不改 dailyTarget（验收 1）", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    const frozenTarget = dailyTarget(useMealStore.getState());
    useMealStore.getState().updateProfile("weight", 80);
    expect(dailyTarget(useMealStore.getState())).toEqual(frozenTarget);
  });

  test("已记录天 setDayType 原子更新快照 + dayTypes（重冻结）", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today, dayTypes: { [today]: "training" } });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    const frozenTraining = useMealStore.getState().dayTargets[today];
    useMealStore.getState().setDayType("rest");
    const after = useMealStore.getState();
    expect(after.dayTypes[today]).toBe("rest");
    expect(after.dayTargets[today]!.dayType).toBe("rest");
    expect(after.dayTargets[today]!.target).toEqual(targetsFor(after.profile, "rest"));
    expect(after.dayTargets[today]!.target).not.toEqual(frozenTraining!.target);
  });

  test("已记录天同值 setDayType no-op 不卡 saving", async () => {
    // dayTypes 已存在同名键：同值切换只触发「重冻结快照」，与现值语义相等 → no-op。
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced", selectedDate: today, dayTypes: { [today]: "training" } });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    await flush();
    expect(useMealStore.getState().persistState).toBe("saved");
    useMealStore.getState().setDayType("training");
    expect(useMealStore.getState().persistState).toBe("saved");
    expect(useMealStore.getState().syncState).toBe("dirty");
  });

  test("未记录天 setDayType 只写 dayTypes 不建快照", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    useMealStore.getState().setDayType("rest");
    expect(useMealStore.getState().dayTypes[today]).toBe("rest");
    expect(useMealStore.getState().dayTargets[today]).toBeUndefined();
  });

  test("clearDay 移除快照", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    expect(useMealStore.getState().dayTargets[today]).toBeDefined();
    useMealStore.getState().clearDay();
    expect(useMealStore.getState().dayTargets[today]).toBeUndefined();
  });

  test("removeEntry 删除当天最后一条后移除快照，重录按新资料重新冻结（评审 HIGH）", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    const firstId = useMealStore.getState().entries[0].id;
    expect(useMealStore.getState().dayTargets[today]).toBeDefined();

    // 删除最后一条 → 快照随 entry 移除（不残留孤儿快照）
    useMealStore.getState().removeEntry(firstId);
    expect(useMealStore.getState().dayTargets[today]).toBeUndefined();

    // 改体重后重录 → 按新资料重新冻结（不再是旧冻结值）
    useMealStore.getState().updateProfile("weight", 80);
    useMealStore.getState().addFood(RICE, 100, "lunch");
    expect(useMealStore.getState().dayTargets[today]!.weight).toBe(80);
  });

  test("addEstimate 有成分冻结 / 空成分不冻结", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    const estimate = {
      name: "番茄炒蛋",
      grams: 200,
      carbs: 5,
      protein: 10,
      fat: 8,
      kcal: 130,
      confidence: "medium" as const,
      note: "",
      ingredients: [{ name: "鸡蛋", grams: 100, carbs: 1, protein: 12.6, fat: 10.6, kcal: 143 }],
    };
    useMealStore.getState().addEstimate(estimate, "lunch", [false]);
    expect(useMealStore.getState().dayTargets[today]).toBeDefined();

    // 空成分估计 → 不冻结
    useMealStore.getState().addEstimate({ ...estimate, ingredients: [] }, "dinner", []);
    const profile2 = { ...useMealStore.getState().profile, weight: 80 };
    useMealStore.setState({ profile: profile2 });
    useMealStore.getState().addEstimate({ ...estimate, ingredients: [] }, "dinner", []);
    expect(useMealStore.getState().dayTargets[today]!.weight).toBe(73); // 仍是首次冻结值
  });

  test("选择器快照优先：effectiveDayType/dailyTarget/activePlanLabel", () => {
    const restSnap = freezeDayTarget(DEFAULT_PROFILE, "rest");
    useMealStore.setState({ hydrated: true, selectedDate: today, dayTypes: {}, dayTargets: { [today]: restSnap } });
    expect(effectiveDayType(useMealStore.getState())).toBe("rest");
    expect(dailyTarget(useMealStore.getState())).toEqual(restSnap.target);
    expect(activePlanLabel(useMealStore.getState())).toBe(restSnap.planLabel);

    // 防御：冻结天切 timing→none 不把快照 dayType 翻成 rest
    const trainSnap = freezeDayTarget(DEFAULT_PROFILE, "training");
    useMealStore.setState({ profile: { ...DEFAULT_PROFILE, timing: "none" }, dayTargets: { [today]: trainSnap } });
    expect(effectiveDayType(useMealStore.getState())).toBe("training");
  });

  test("applyState 剪除孤儿快照（跨设备清空自愈）", async () => {
    // 模拟 hydration：remote 状态里 dayTargets 有孤儿日期（无 entries）
    useMealStore.setState({ hydrated: true, serverURL: SERVER });
    mockTokenStore.read.mockResolvedValue("token");
    mockFetchState.mockResolvedValue({
      version: 1,
      state: {
        profile: DEFAULT_PROFILE,
        entries: [{ id: "remote-1", dateKey: today, mealID: "lunch", foodName: "清蒸鲈鱼", grams: 200, per100: { carbs: 0, protein: 20, fat: 5, kcal: 125 } }],
        customFoods: [],
        dayTypes: {},
        dayTargets: { [today]: freezeDayTarget(DEFAULT_PROFILE, "training"), "2026-08-01": freezeDayTarget(DEFAULT_PROFILE, "rest") },
        deletedEntryIDs: [],
        deletedFoodIDs: [],
      },
      updatedAt: null,
    });
    mockPushState.mockResolvedValue({ version: 2, state: null, updatedAt: null });
    await useMealStore.getState().syncNow();
    expect(useMealStore.getState().dayTargets[today]).toBeDefined();
    expect(useMealStore.getState().dayTargets["2026-08-01"]).toBeUndefined(); // 孤儿被剪除
  });
});

describe("F0-06 撤销与跨午夜校正", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    jest.clearAllMocks();
    mockJsonStore.read.mockResolvedValue(null);
    mockJsonStore.write.mockResolvedValue(undefined);
    mockTokenStore.read.mockResolvedValue(null);
  });

  afterEach(async () => {
    jest.useRealTimers();
    await flush();
  });

  const today = "2026-08-16";

  // 在当前选中日加一条熟米饭，返回生成的 entry id。
  function seedEntry(): string {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    return useMealStore.getState().entries[0].id;
  }

  test("refreshTodayIfNeeded：停在旧今天 → 跳到真实今天", () => {
    useMealStore.setState({ hydrated: true, baselineToday: "2026-08-15", selectedDate: "2026-08-15" });
    useMealStore.getState().refreshTodayIfNeeded();
    const state = useMealStore.getState();
    expect(state.selectedDate).toBe(today);
    expect(state.baselineToday).toBe(today);
  });

  test("refreshTodayIfNeeded：翻历史 → 只推进基准，不打断", () => {
    useMealStore.setState({ hydrated: true, baselineToday: "2026-08-15", selectedDate: "2026-08-10" });
    useMealStore.getState().refreshTodayIfNeeded();
    const state = useMealStore.getState();
    expect(state.selectedDate).toBe("2026-08-10");
    expect(state.baselineToday).toBe(today);
  });

  test("setDate 落到真实今天时同步 baselineToday，落历史不同步（评审 M1 修复）", () => {
    useMealStore.setState({ hydrated: true, baselineToday: "2026-08-15", selectedDate: "2026-08-15" });
    // 点「回到今天」→ 落到真实今天 → baselineToday 同步为今天
    useMealStore.getState().setDate(today);
    expect(useMealStore.getState().baselineToday).toBe(today);
    // 翻到历史日期 → baselineToday 保持今天不动
    useMealStore.getState().setDate("2026-08-10");
    expect(useMealStore.getState().baselineToday).toBe(today);
  });

  test("refreshTodayIfNeeded：同日 → 全程 no-op", () => {
    useMealStore.setState({ hydrated: true, baselineToday: today, selectedDate: today });
    useMealStore.getState().refreshTodayIfNeeded();
    const state = useMealStore.getState();
    expect(state.selectedDate).toBe(today);
    expect(state.baselineToday).toBe(today);
  });

  test("removeEntry 记录 lastRemoved.entry 且 id 进入 tombstone", () => {
    const id = seedEntry();
    useMealStore.getState().removeEntry(id);
    const state = useMealStore.getState();
    expect(state.lastRemoved?.entry.id).toBe(id);
    expect(state.deletedEntryIDs).toContain(id);
  });

  test("undoRemoval → 条目回表、tombstone 移除、lastRemoved 清空、syncState dirty", () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced", selectedDate: today });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    const id = useMealStore.getState().entries[0].id;
    useMealStore.getState().removeEntry(id);
    useMealStore.getState().undoRemoval();
    const state = useMealStore.getState();
    expect(state.entries.some((entry) => entry.id === id)).toBe(true);
    expect(state.deletedEntryIDs).not.toContain(id);
    expect(state.lastRemoved).toBeNull();
    expect(state.syncState).toBe("dirty");
  });

  test("lastRemoved 为空时 undoRemoval 纯 no-op，不标 dirty 不标 saving", () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced", selectedDate: today });
    useMealStore.getState().undoRemoval();
    const state = useMealStore.getState();
    expect(state.syncState).toBe("synced");
    expect(state.persistState).toBe("saved");
  });

  test("8s 后撤销条自动消失（lastRemoved 置 null）", () => {
    const id = seedEntry();
    useMealStore.getState().removeEntry(id);
    expect(useMealStore.getState().lastRemoved).not.toBeNull();
    act(() => {
      jest.advanceTimersByTime(8000);
    });
    expect(useMealStore.getState().lastRemoved).toBeNull();
  });

  test("删最后一条后撤销恢复快照；窗口内补记则保留新快照", () => {
    // A：删除当天最后一条 → 快照移除 → 撤销 → 恢复捕获的快照
    const id = seedEntry();
    const frozen = useMealStore.getState().dayTargets[today];
    expect(frozen).toBeDefined();
    useMealStore.getState().removeEntry(id);
    expect(useMealStore.getState().dayTargets[today]).toBeUndefined();
    useMealStore.getState().undoRemoval();
    expect(useMealStore.getState().dayTargets[today]).toEqual(frozen);

    // B：删除后改体重并补记（触发新冻结），撤销不覆盖新快照
    useMealStore.getState().removeEntry(id);
    useMealStore.getState().updateProfile("weight", 80);
    useMealStore.getState().addFood(RICE, 100, "dinner");
    useMealStore.getState().undoRemoval();
    expect(useMealStore.getState().dayTargets[today]!.weight).toBe(80);
  });

  test("clearDay 一并清空 lastRemoved", () => {
    const id = seedEntry();
    useMealStore.getState().removeEntry(id);
    expect(useMealStore.getState().lastRemoved).not.toBeNull();
    useMealStore.getState().addFood(RICE, 100, "lunch");
    useMealStore.getState().clearDay();
    expect(useMealStore.getState().lastRemoved).toBeNull();
  });
});

describe("F0-07 记录一致性与跨平台断链", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-16T10:00:00"));
    resetStore();
    jest.clearAllMocks();
    mockJsonStore.read.mockResolvedValue(null);
    mockJsonStore.write.mockResolvedValue(undefined);
    mockTokenStore.read.mockResolvedValue(null);
  });

  afterEach(async () => {
    jest.useRealTimers();
    await flush();
  });

  const today = "2026-08-16";

  // DEFAULT_PROFILE beforeDinner → trainingMeals[0] = breakfast。
  test("addFood 非法 mealID → 强制为当前方案第一餐", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    useMealStore.getState().addFood(RICE, 100, "garbage");
    const state = useMealStore.getState();
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0].mealID).toBe("breakfast");
  });

  // 评审 MEDIUM：全局合法但 beforeDinner 无 post 餐 → 仍要强制，避免展示早饭、写入 post 幽灵条目。
  test("addFood 全局合法但不在当前方案餐次的 mealID → 强制为当前方案第一餐", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    useMealStore.getState().addFood(RICE, 100, "post");
    const state = useMealStore.getState();
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0].mealID).toBe("breakfast"); // beforeDinner 无 post，回退第一餐
  });

  test("addEstimate 0 克/空名成分不入餐、不污染食材库；正常成分仍入且冻结", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    const estimate = {
      name: "混合",
      grams: 100,
      carbs: 1,
      protein: 12.6,
      fat: 10.6,
      kcal: 143,
      confidence: "medium" as const,
      note: "",
      ingredients: [
        { name: "鸡蛋", grams: 100, carbs: 1, protein: 12.6, fat: 10.6, kcal: 143 },
        { name: "水", grams: 0, carbs: 0, protein: 0, fat: 0, kcal: 0 },
        { name: "", grams: 50, carbs: 0, protein: 0, fat: 0, kcal: 0 },
      ],
    };
    useMealStore.getState().addEstimate(estimate, "lunch", [true, true, true]);
    const state = useMealStore.getState();
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0].foodName).toBe("鸡蛋");
    expect(state.entries[0].mealID).toBe("lunch");
    // 只有有效成分入食材库（0 克/空名不污染）
    expect(state.customFoods).toHaveLength(1);
    expect(state.customFoods[0].name).toBe("鸡蛋");
    expect(state.dayTargets[today]).toBeDefined();
  });

  test("addEstimate kcal 为 0 但宏量有值 → 入库补热量", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    useMealStore.getState().addEstimate(
      {
        name: "鸡胸",
        grams: 100,
        carbs: 0,
        protein: 25,
        fat: 4,
        kcal: 0,
        confidence: "medium" as const,
        note: "",
        ingredients: [{ name: "熟鸡胸肉（我的）", grams: 100, carbs: 0, protein: 25, fat: 4, kcal: 0 }],
      },
      "lunch",
      [true],
    );
    const state = useMealStore.getState();
    expect(state.customFoods[0].per100.kcal).toBe(25 * 4 + 4 * 9);
    expect(state.entries[0].per100.kcal).toBe(25 * 4 + 4 * 9);
  });

  test("addEstimate 非法 mealID → 强制为当前方案第一餐", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    const estimate = {
      name: "蛋",
      grams: 100,
      carbs: 1,
      protein: 12.6,
      fat: 10.6,
      kcal: 143,
      confidence: "high" as const,
      note: "",
      ingredients: [{ name: "鸡蛋", grams: 100, carbs: 1, protein: 12.6, fat: 10.6, kcal: 143 }],
    };
    useMealStore.getState().addEstimate(estimate, "garbage", [false]);
    expect(useMealStore.getState().entries[0].mealID).toBe("breakfast");
  });

  test("addEstimate 全 0 克/空名 → 零添加、不冻结", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    const estimate = {
      name: "空",
      grams: 0,
      carbs: 0,
      protein: 0,
      fat: 0,
      kcal: 0,
      confidence: "low" as const,
      note: "",
      ingredients: [{ name: "", grams: 0, carbs: 0, protein: 0, fat: 0, kcal: 0 }],
    };
    useMealStore.getState().addEstimate(estimate, "lunch", [true]);
    const state = useMealStore.getState();
    expect(state.entries).toHaveLength(0);
    expect(state.customFoods).toHaveLength(0);
    expect(state.dayTargets[today]).toBeUndefined();
  });
});

describe("F0-08 数据权利：导出 / 导入 / 清空", () => {
  const mockDeleteServerData = ServerAPI.deleteServerData as jest.Mock;
  const fullSavedState = {
    profile: DEFAULT_PROFILE,
    entries: [{ id: "exp-1", dateKey: "2026-08-16", mealID: "lunch", foodName: "清蒸鲈鱼", grams: 200, per100: { carbs: 0, protein: 20, fat: 5, kcal: 125 } }],
    customFoods: [{ id: "cf-1", name: "鸡蛋", category: "蛋白质", per100: { carbs: 1, protein: 12.6, fat: 10.6, kcal: 143 } }],
    dayTypes: {},
    dayTargets: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  };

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

  test("exportJSON 序列化当前快照（可再导入）", () => {
    useMealStore.setState({ hydrated: true, entries: fullSavedState.entries });
    const parsed = JSON.parse(useMealStore.getState().exportJSON());
    expect(parsed.entries).toEqual(fullSavedState.entries);
    expect(parsed.profile).toEqual(DEFAULT_PROFILE);
  });

  test("importState 合法 → ok:true + 应用 + 触发写盘", async () => {
    useMealStore.setState({ hydrated: true });
    const result = useMealStore.getState().importState(JSON.stringify(fullSavedState));
    expect(result).toEqual({ ok: true });
    expect(useMealStore.getState().entries).toEqual(fullSavedState.entries);
    expect(useMealStore.getState().customFoods).toEqual(fullSavedState.customFoods);
    await flush();
    expect(mockJsonStore.write).toHaveBeenCalledWith(STATE_KEY, expect.any(String));
  });

  test("importState 非法 JSON → ok:false + 状态不变", () => {
    useMealStore.setState({ hydrated: true, entries: fullSavedState.entries });
    const result = useMealStore.getState().importState("not json{");
    expect(result).toEqual({ ok: false, error: "无法识别的备份文件。" });
    expect(useMealStore.getState().entries).toEqual(fullSavedState.entries);
  });

  test("importState 缺扩展数组 → normalizeImport 补齐不崩", async () => {
    useMealStore.setState({ hydrated: true });
    const minimal = { profile: DEFAULT_PROFILE, entries: fullSavedState.entries };
    const result = useMealStore.getState().importState(JSON.stringify(minimal));
    expect(result).toEqual({ ok: true });
    expect(useMealStore.getState().entries).toEqual(fullSavedState.entries);
    expect(useMealStore.getState().customFoods).toEqual([]);
    expect(useMealStore.getState().dayTargets).toEqual({});
    expect(useMealStore.getState().deletedEntryIDs).toEqual([]);
  });

  test("wipeAllData → 删 token/key + 调用服务端删除 + 复位 pristine", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, entries: fullSavedState.entries, customFoods: fullSavedState.customFoods, syncState: "synced" });
    mockDeleteServerData.mockResolvedValue({ states: 1, analyses: 2, usage: 0, devicesRevoked: 1 });
    await useMealStore.getState().wipeAllData();
    expect(mockDeleteServerData).toHaveBeenCalledWith(SERVER);
    expect(mockTokenStore.delete).toHaveBeenCalled();
    expect(mockJsonStore.remove).toHaveBeenCalledWith(STATE_KEY);
    expect(mockJsonStore.remove).toHaveBeenCalledWith(SERVER_URL_KEY);
    const s = useMealStore.getState();
    expect(s.serverURL).toBe("");
    expect(s.entries).toEqual([]);
    expect(s.customFoods).toEqual([]);
    expect(s.syncState).toBe("local");
  });

  test("wipeAllData 未配对 → 不调服务端，仍清空本机", async () => {
    useMealStore.setState({ hydrated: true, serverURL: "", entries: fullSavedState.entries, syncState: "local" });
    await useMealStore.getState().wipeAllData();
    expect(mockDeleteServerData).not.toHaveBeenCalled();
    expect(mockJsonStore.remove).toHaveBeenCalledWith(STATE_KEY);
    expect(useMealStore.getState().serverURL).toBe("");
  });
});

describe("F1-01 首次设置", () => {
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

  test("内存初始：未完成、频率为空", () => {
    expect(useMealStore.getState().setupCompleted).toBe(false);
    expect(useMealStore.getState().trainingDaysPerWeek).toBeNull();
  });

  test("completeSetup 写入资料、频率并标完成", () => {
    useMealStore.setState({ hydrated: true });
    const next = { ...DEFAULT_PROFILE, weight: 80, goal: "gain" as const };
    useMealStore.getState().completeSetup({ profile: next, trainingDaysPerWeek: 4 });
    const state = useMealStore.getState();
    expect(state.setupCompleted).toBe(true);
    expect(state.trainingDaysPerWeek).toBe(4);
    expect(state.profile.weight).toBe(80);
    expect(state.profile.goal).toBe("gain");
  });

  test("completeSetup 非法频率归一为 null", () => {
    useMealStore.setState({ hydrated: true });
    useMealStore.getState().completeSetup({ profile: DEFAULT_PROFILE, trainingDaysPerWeek: 8 });
    expect(useMealStore.getState().trainingDaysPerWeek).toBeNull();
    expect(useMealStore.getState().setupCompleted).toBe(true);
  });

  test("setProfile 在未完成时一并标完成", () => {
    useMealStore.setState({ hydrated: true, setupCompleted: false });
    useMealStore.getState().setProfile({ ...DEFAULT_PROFILE, weight: 70 });
    expect(useMealStore.getState().setupCompleted).toBe(true);
    expect(useMealStore.getState().profile.weight).toBe(70);
  });

  test("skipSetup 保持未完成且不改资料", () => {
    useMealStore.setState({ hydrated: true, setupCompleted: false, profile: DEFAULT_PROFILE });
    useMealStore.getState().skipSetup();
    expect(useMealStore.getState().setupCompleted).toBe(false);
    expect(useMealStore.getState().profile).toEqual(DEFAULT_PROFILE);
  });

  test("wipeAllData 把完成态打回未完成", async () => {
    useMealStore.setState({ hydrated: true, setupCompleted: true, trainingDaysPerWeek: 5 });
    await useMealStore.getState().wipeAllData();
    expect(useMealStore.getState().setupCompleted).toBe(false);
    expect(useMealStore.getState().trainingDaysPerWeek).toBeNull();
  });
});

describe("F2-01 每日训练情境", () => {
  const today = "2026-08-16";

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

  test("已完成且 pending 时 addFood 不写 dayTargets，随后 setDayType 才冻", () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      trainingDaysPerWeek: 4,
      selectedDate: today,
      dayTypes: {},
      dayTargets: {},
    });
    expect(effectiveSituation(useMealStore.getState())).toBe("pending");
    useMealStore.getState().addFood(RICE, 100, "lunch");
    expect(useMealStore.getState().dayTargets[today]).toBeUndefined();
    useMealStore.getState().setDayType("training");
    expect(useMealStore.getState().dayTypes[today]).toBe("training");
    expect(useMealStore.getState().dayTargets[today]?.dayType).toBe("training");
  });

  test("setTrainingDaysPerWeek 不改旧 dayTypes 或 timing", () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      trainingDaysPerWeek: 4,
      selectedDate: today,
      dayTypes: { [today]: "training", "2026-08-10": "rest" },
      profile: DEFAULT_PROFILE,
    });
    useMealStore.getState().setTrainingDaysPerWeek(6);
    const state = useMealStore.getState();
    expect(state.trainingDaysPerWeek).toBe(6);
    expect(state.dayTypes).toEqual({ [today]: "training", "2026-08-10": "rest" });
    expect(state.profile.timing).toBe(DEFAULT_PROFILE.timing);
  });

  test("冻后改体重和 timing，总结仍用快照目标与冻时段", () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      selectedDate: today,
      dayTypes: { [today]: "training" },
    });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    const before = daySummaryFor(useMealStore.getState());
    expect(before?.kcalBand).toBe("low");
    expect(before?.mealTotal).toBe(4);
    useMealStore.getState().updateProfile("weight", 80);
    useMealStore.getState().changePlan("gain", "none");
    const after = daySummaryFor(useMealStore.getState());
    expect(after?.kcalBand).toBe("low");
    expect(after?.mealTotal).toBe(4);
    expect(after?.unrecordedNames).toEqual(before?.unrecordedNames);
  });

  test("pending addFood 无快照则无总结", () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      trainingDaysPerWeek: 4,
      selectedDate: today,
      dayTypes: {},
      dayTargets: {},
    });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    expect(useMealStore.getState().dayTargets[today]).toBeUndefined();
    expect(daySummaryFor(useMealStore.getState())).toBeNull();
  });

  test("选 0 天不自动改 timing", () => {
    useMealStore.setState({
      hydrated: true,
      setupCompleted: true,
      trainingDaysPerWeek: 4,
      selectedDate: today,
      profile: DEFAULT_PROFILE,
    });
    useMealStore.getState().setTrainingDaysPerWeek(0);
    expect(useMealStore.getState().profile.timing).toBe(DEFAULT_PROFILE.timing);
    expect(effectiveSituation(useMealStore.getState())).toBe("rest");
  });
});

describe("F1-02 复制餐次", () => {
  const today = "2026-08-16";
  const yesterday = "2026-08-15";
  const RICE_PER100 = RICE.per100;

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

  function seedYesterdayLunch() {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      persistState: "saved",
      entries: [
        {
          id: "e-y-rice",
          dateKey: yesterday,
          mealID: "lunch",
          foodName: "熟米饭",
          grams: 100,
          per100: RICE_PER100,
        },
      ],
    });
  }

  test("写入新 id，源日期与克数不动", () => {
    seedYesterdayLunch();
    useMealStore.getState().copyMealEntries("lunch", [{ foodName: "熟米饭", grams: 100, per100: RICE_PER100 }], "copy");
    const state = useMealStore.getState();
    const copies = state.entries.filter((entry) => entry.dateKey === today);
    expect(copies).toHaveLength(1);
    expect(copies[0].id).not.toBe("e-y-rice");
    expect(copies[0].foodName).toBe("熟米饭");
    expect(copies[0].grams).toBe(100);
    expect(copies[0].per100).toEqual(RICE_PER100);
    expect(copies[0].mealID).toBe("lunch");
    const source = state.entries.find((entry) => entry.id === "e-y-rice");
    expect(source?.dateKey).toBe(yesterday);
    expect(source?.grams).toBe(100);
  });

  test("append 到已有午饭", () => {
    seedYesterdayLunch();
    useMealStore.setState({
      entries: [
        ...useMealStore.getState().entries,
        { id: "e-today", dateKey: today, mealID: "lunch", foodName: "香蕉（可食部）", grams: 80, per100: { carbs: 22, protein: 1.1, fat: 0.3, kcal: 89 } },
      ],
    });
    useMealStore.getState().copyMealEntries("lunch", [{ foodName: "熟米饭", grams: 150, per100: RICE_PER100 }], "copy");
    const lunch = useMealStore.getState().entries.filter((entry) => entry.dateKey === today && entry.mealID === "lunch");
    expect(lunch.map((entry) => entry.foodName)).toEqual(["香蕉（可食部）", "熟米饭"]);
    expect(lunch[1].grams).toBe(150);
  });

  test("空天首次复制冻结当日目标", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    useMealStore.getState().copyMealEntries("lunch", [{ foodName: "熟米饭", grams: 100, per100: RICE_PER100 }], "copy");
    const snap = useMealStore.getState().dayTargets[today];
    expect(snap).toBeDefined();
    expect(snap!.dayType).toBe("training");
    expect(snap!.weight).toBe(73);
  });

  test("已冻结天再复制不覆盖快照", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today });
    useMealStore.getState().addFood(RICE, 100, "breakfast");
    const first = useMealStore.getState().dayTargets[today];
    useMealStore.getState().updateProfile("weight", 80);
    useMealStore.getState().copyMealEntries("lunch", [{ foodName: "熟米饭", grams: 100, per100: RICE_PER100 }], "copy");
    expect(useMealStore.getState().dayTargets[today]).toEqual(first);
  });

  test("旧数据天（有条目无快照）复制不补冻", () => {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      entries: [{ id: "e-old", dateKey: today, mealID: "breakfast", foodName: "旧餐", grams: 100, per100: RICE_PER100 }],
    });
    useMealStore.getState().copyMealEntries("lunch", [{ foodName: "熟米饭", grams: 100, per100: RICE_PER100 }], "copy");
    expect(useMealStore.getState().dayTargets[today]).toBeUndefined();
  });

  test("空草稿不写、不 dirty、不冻", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today, persistState: "saved", serverURL: SERVER, syncState: "synced" });
    useMealStore.getState().copyMealEntries("lunch", [], "copy");
    useMealStore.getState().copyMealEntries("lunch", [{ foodName: "熟米饭", grams: 0, per100: RICE_PER100 }], "copy");
    const state = useMealStore.getState();
    expect(state.entries).toHaveLength(0);
    expect(state.persistState).toBe("saved");
    expect(state.syncState).toBe("synced");
    expect(state.dayTargets[today]).toBeUndefined();
  });

  test("已删自定义食物仍按快照写入", () => {
    const customPer100 = { carbs: 10, protein: 20, fat: 5, kcal: 165 };
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      deletedFoodIDs: ["custom-gone"],
      customFoods: [],
    });
    useMealStore.getState().copyMealEntries("lunch", [{ foodName: "已删自定义", grams: 80, per100: customPer100 }], "copy");
    const copy = useMealStore.getState().entries[0];
    expect(copy.foodName).toBe("已删自定义");
    expect(copy.per100).toEqual(customPer100);
    expect(copy.grams).toBe(80);
  });

  test("配对 synced 下真实复制标 dirty", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today, serverURL: SERVER, syncState: "synced" });
    useMealStore.getState().copyMealEntries("lunch", [{ foodName: "熟米饭", grams: 100, per100: RICE_PER100 }], "copy");
    expect(useMealStore.getState().syncState).toBe("dirty");
  });

  test("copySourcesFor 包装 findCopySources", () => {
    seedYesterdayLunch();
    const found = copySourcesFor(useMealStore.getState(), "lunch");
    expect(found).toHaveLength(1);
    expect(found[0].kind).toBe("yesterday");
    expect(found[0].dateKey).toBe(yesterday);
    expect(copySourcesFor(useMealStore.getState(), "dinner")).toEqual([]);
  });
});

describe("F1-03 收藏与常用份量", () => {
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

  test("内存初始：两个 map 都是空对象", () => {
    expect(useMealStore.getState().favorites).toEqual({});
    expect(useMealStore.getState().defaultPortions).toEqual({});
  });

  test("toggleFavorite 熟米饭 → 米饭 true，写盘含该 key", async () => {
    useMealStore.setState({ hydrated: true });
    useMealStore.getState().toggleFavorite("熟米饭");
    expect(useMealStore.getState().favorites["米饭"]).toBe(true);
    await flush();
    const written = mockJsonStore.write.mock.calls.find((call) => call[0] === STATE_KEY)?.[1] as string;
    expect(JSON.parse(written).favorites["米饭"]).toBe(true);
  });

  test("再 toggle 写成 false，key 仍在", () => {
    useMealStore.setState({ hydrated: true });
    useMealStore.getState().toggleFavorite("熟米饭");
    useMealStore.getState().toggleFavorite("熟米饭");
    expect(useMealStore.getState().favorites["米饭"]).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(useMealStore.getState().favorites, "米饭")).toBe(true);
  });

  test("空名 no-op，persistState 保持 saved", () => {
    useMealStore.setState({ hydrated: true, persistState: "saved" });
    useMealStore.getState().toggleFavorite("   ");
    expect(useMealStore.getState().favorites).toEqual({});
    expect(useMealStore.getState().persistState).toBe("saved");
  });

  test("addFood 180g 写 defaultPortions.米饭", () => {
    useMealStore.setState({ hydrated: true });
    useMealStore.getState().addFood(RICE, 180, "lunch");
    expect(useMealStore.getState().defaultPortions["米饭"]).toBe(180);
    expect(useMealStore.getState().entries).toHaveLength(1);
  });

  test("再 addFood 180g 仍写第二条，份量不变", () => {
    useMealStore.setState({ hydrated: true });
    useMealStore.getState().addFood(RICE, 180, "lunch");
    useMealStore.getState().addFood(RICE, 180, "lunch");
    expect(useMealStore.getState().entries).toHaveLength(2);
    expect(useMealStore.getState().defaultPortions["米饭"]).toBe(180);
  });

  test("addFood grams<=0 不写份量", () => {
    useMealStore.setState({ hydrated: true });
    useMealStore.getState().addFood(RICE, 0, "lunch");
    expect(useMealStore.getState().defaultPortions["米饭"]).toBeUndefined();
  });

  test("copyMealEntries 两草稿写两个 key", () => {
    useMealStore.setState({ hydrated: true });
    useMealStore.getState().copyMealEntries(
      "lunch",
      [
        { foodName: "熟米饭", grams: 180, per100: RICE.per100 },
        { foodName: "熟鸡胸肉", grams: 150, per100: { carbs: 0, protein: 25, fat: 4, kcal: 136 } },
      ],
      "copy",
    );
    expect(useMealStore.getState().defaultPortions["米饭"]).toBe(180);
    expect(useMealStore.getState().defaultPortions["鸡胸肉"]).toBe(150);
  });

  test("addEstimate 有效成分写 key，0g/空名跳过", () => {
    useMealStore.setState({ hydrated: true });
    useMealStore.getState().addEstimate(
      {
        name: "便当",
        grams: 330,
        carbs: 54,
        protein: 42,
        fat: 6.5,
        kcal: 443,
        confidence: "medium",
        note: "",
        ingredients: [
          { name: "熟米饭", grams: 180, carbs: 54, protein: 4.7, fat: 0.5, kcal: 239 },
          { name: "熟鸡胸肉", grams: 150, carbs: 0, protein: 37.5, fat: 6, kcal: 204 },
          { name: "   ", grams: 50, carbs: 0, protein: 0, fat: 0, kcal: 0 },
          { name: "油", grams: 0, carbs: 0, protein: 0, fat: 0, kcal: 0 },
        ],
      },
      "lunch",
      [false, false, false, false],
    );
    expect(useMealStore.getState().defaultPortions["米饭"]).toBe(180);
    expect(useMealStore.getState().defaultPortions["鸡胸肉"]).toBe(150);
    expect(useMealStore.getState().defaultPortions["油"]).toBeUndefined();
  });

  test("AI 替换同名自定义，收藏 key 仍 true", () => {
    useMealStore.setState({ hydrated: true });
    useMealStore.getState().toggleFavorite("熟米饭");
    useMealStore.getState().addEstimate(
      {
        name: "便当",
        grams: 180,
        carbs: 54,
        protein: 4.7,
        fat: 0.5,
        kcal: 239,
        confidence: "high",
        note: "",
        ingredients: [{ name: "熟米饭", grams: 180, carbs: 54, protein: 4.7, fat: 0.5, kcal: 239 }],
      },
      "lunch",
      [true],
    );
    expect(useMealStore.getState().favorites["米饭"]).toBe(true);
    expect(useMealStore.getState().customFoods[0].id).toMatch(/^custom-/);
  });

  test("clearDay 保留收藏和份量", () => {
    useMealStore.setState({ hydrated: true, selectedDate: "2026-08-16" });
    useMealStore.getState().toggleFavorite("熟米饭");
    useMealStore.getState().addFood(RICE, 180, "lunch");
    useMealStore.getState().clearDay();
    expect(useMealStore.getState().entries).toHaveLength(0);
    expect(useMealStore.getState().favorites["米饭"]).toBe(true);
    expect(useMealStore.getState().defaultPortions["米饭"]).toBe(180);
  });

  test("wipeAllData 清空两个 map", async () => {
    useMealStore.setState({
      hydrated: true,
      favorites: { 米饭: true },
      defaultPortions: { 米饭: 180 },
    });
    await useMealStore.getState().wipeAllData();
    expect(useMealStore.getState().favorites).toEqual({});
    expect(useMealStore.getState().defaultPortions).toEqual({});
  });

  test("importState 旧备份无字段 → maps {}", () => {
    useMealStore.setState({ hydrated: true, favorites: { 米饭: true }, defaultPortions: { 米饭: 180 } });
    const result = useMealStore.getState().importState(
      JSON.stringify({ profile: DEFAULT_PROFILE, entries: [] }),
    );
    expect(result).toEqual({ ok: true });
    expect(useMealStore.getState().favorites).toEqual({});
    expect(useMealStore.getState().defaultPortions).toEqual({});
  });

  test("importState 带收藏和份量 → 应用", () => {
    useMealStore.setState({ hydrated: true });
    const result = useMealStore.getState().importState(
      JSON.stringify({
        profile: DEFAULT_PROFILE,
        entries: [],
        favorites: { 米饭: true },
        defaultPortions: { 米饭: 180 },
      }),
    );
    expect(result).toEqual({ ok: true });
    expect(useMealStore.getState().favorites["米饭"]).toBe(true);
    expect(useMealStore.getState().defaultPortions["米饭"]).toBe(180);
  });

  test("exportJSON 含两个 map", () => {
    useMealStore.setState({ hydrated: true, favorites: { 米饭: false }, defaultPortions: { 米饭: 180 } });
    const parsed = JSON.parse(useMealStore.getState().exportJSON());
    expect(parsed.favorites).toEqual({ 米饭: false });
    expect(parsed.defaultPortions).toEqual({ 米饭: 180 });
  });

  test("配对 synced + toggle → dirty", () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    useMealStore.getState().toggleFavorite("熟米饭");
    expect(useMealStore.getState().syncState).toBe("dirty");
  });
});

describe("F1-04 整餐模板", () => {
  const today = "2026-08-16";
  const CHICKEN = { carbs: 0, protein: 25, fat: 4, kcal: 136 };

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

  function seedLunch() {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      persistState: "saved",
      entries: [
        { id: "e-rice", dateKey: today, mealID: "lunch", foodName: "熟米饭", grams: 100, per100: RICE.per100 },
        { id: "e-chicken", dateKey: today, mealID: "lunch", foodName: "熟鸡胸肉", grams: 150, per100: CHICKEN },
      ],
    });
  }

  test("内存初始：templates / tombstones 都是空数组", () => {
    expect(useMealStore.getState().templates).toEqual([]);
    expect(useMealStore.getState().deletedTemplateIDs).toEqual([]);
  });

  test("save 快照当前餐，不改 entries", () => {
    seedLunch();
    useMealStore.getState().saveMealTemplate("lunch", "训练午饭", "training");
    const state = useMealStore.getState();
    expect(state.templates).toHaveLength(1);
    expect(state.templates[0].name).toBe("训练午饭");
    expect(state.templates[0].dayType).toBe("training");
    expect(state.templates[0].items).toEqual([
      { foodName: "熟米饭", grams: 100, per100: RICE.per100 },
      { foodName: "熟鸡胸肉", grams: 150, per100: CHICKEN },
    ]);
    expect(state.entries.map((entry) => entry.id)).toEqual(["e-rice", "e-chicken"]);
  });

  test("空餐 / 空名 no-op，persistState 保持 saved", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today, persistState: "saved" });
    useMealStore.getState().saveMealTemplate("lunch", "训练午饭", "training");
    useMealStore.getState().saveMealTemplate("lunch", "   ", "training");
    seedLunch();
    useMealStore.setState({ persistState: "saved" });
    useMealStore.getState().saveMealTemplate("lunch", "   ", "training");
    expect(useMealStore.getState().templates).toEqual([]);
    expect(useMealStore.getState().persistState).toBe("saved");
  });

  test("同名再存追加，不去重", () => {
    seedLunch();
    useMealStore.getState().saveMealTemplate("lunch", "训练午饭", "training");
    useMealStore.getState().saveMealTemplate("lunch", "训练午饭", "training");
    expect(useMealStore.getState().templates).toHaveLength(2);
    expect(useMealStore.getState().templates[0].id).not.toBe(useMealStore.getState().templates[1].id);
  });

  test("update 只改名和日型，items / entries 冻结", () => {
    seedLunch();
    useMealStore.getState().saveMealTemplate("lunch", "训练午饭", "training");
    const id = useMealStore.getState().templates[0].id;
    const items = useMealStore.getState().templates[0].items;
    useMealStore.getState().updateMealTemplate(id, "休息午饭", "rest");
    const updated = useMealStore.getState().templates[0];
    expect(updated.name).toBe("休息午饭");
    expect(updated.dayType).toBe("rest");
    expect(updated.items).toEqual(items);
    expect(useMealStore.getState().entries).toHaveLength(2);
  });

  test("update 找不到 / 空名 no-op", () => {
    seedLunch();
    useMealStore.getState().saveMealTemplate("lunch", "训练午饭", "training");
    useMealStore.setState({ persistState: "saved" });
    useMealStore.getState().updateMealTemplate("missing", "新名", "rest");
    useMealStore.getState().updateMealTemplate(useMealStore.getState().templates[0].id, "   ", "rest");
    expect(useMealStore.getState().templates[0].name).toBe("训练午饭");
    expect(useMealStore.getState().persistState).toBe("saved");
  });

  test("remove 写 tombstone，不碰 entries", () => {
    seedLunch();
    useMealStore.getState().saveMealTemplate("lunch", "训练午饭", "training");
    const id = useMealStore.getState().templates[0].id;
    useMealStore.getState().removeMealTemplate(id);
    expect(useMealStore.getState().templates).toEqual([]);
    expect(useMealStore.getState().deletedTemplateIDs).toEqual([id]);
    expect(useMealStore.getState().entries).toHaveLength(2);
  });

  test("remove 找不到 no-op", () => {
    useMealStore.setState({ hydrated: true, persistState: "saved" });
    useMealStore.getState().removeMealTemplate("missing");
    expect(useMealStore.getState().deletedTemplateIDs).toEqual([]);
    expect(useMealStore.getState().persistState).toBe("saved");
  });

  test("clearDay 留模板", () => {
    seedLunch();
    useMealStore.getState().saveMealTemplate("lunch", "训练午饭", "training");
    useMealStore.getState().clearDay();
    expect(useMealStore.getState().entries).toHaveLength(0);
    expect(useMealStore.getState().templates).toHaveLength(1);
  });

  test("wipeAllData 清空两字段", async () => {
    useMealStore.setState({
      hydrated: true,
      templates: [{ id: "t1", name: "午饭", dayType: "training", items: [{ foodName: "熟米饭", grams: 100, per100: RICE.per100 }] }],
      deletedTemplateIDs: ["gone"],
    });
    await useMealStore.getState().wipeAllData();
    expect(useMealStore.getState().templates).toEqual([]);
    expect(useMealStore.getState().deletedTemplateIDs).toEqual([]);
  });

  test("importState 旧备份无字段 → []", () => {
    useMealStore.setState({
      hydrated: true,
      templates: [{ id: "t1", name: "午饭", dayType: "training", items: [{ foodName: "熟米饭", grams: 100, per100: RICE.per100 }] }],
    });
    const result = useMealStore.getState().importState(JSON.stringify({ profile: DEFAULT_PROFILE, entries: [] }));
    expect(result).toEqual({ ok: true });
    expect(useMealStore.getState().templates).toEqual([]);
    expect(useMealStore.getState().deletedTemplateIDs).toEqual([]);
  });

  test("exportJSON 含两字段", () => {
    useMealStore.setState({
      hydrated: true,
      templates: [{ id: "t1", name: "午饭", dayType: "training", items: [{ foodName: "熟米饭", grams: 100, per100: RICE.per100 }] }],
      deletedTemplateIDs: ["gone"],
    });
    const parsed = JSON.parse(useMealStore.getState().exportJSON());
    expect(parsed.templates[0].name).toBe("午饭");
    expect(parsed.deletedTemplateIDs).toEqual(["gone"]);
  });

  test("配对 synced + save → dirty", () => {
    seedLunch();
    useMealStore.setState({ serverURL: SERVER, syncState: "synced" });
    useMealStore.getState().saveMealTemplate("lunch", "训练午饭", "training");
    expect(useMealStore.getState().syncState).toBe("dirty");
  });

  test("apply 走 copyMealEntries 追加新 uuid", () => {
    seedLunch();
    useMealStore.getState().saveMealTemplate("lunch", "训练午饭", "training");
    useMealStore.getState().clearDay();
    const items = useMealStore.getState().templates[0].items;
    useMealStore.getState().copyMealEntries("lunch", items, "template");
    const lunch = useMealStore.getState().entries.filter((entry) => entry.mealID === "lunch");
    expect(lunch).toHaveLength(2);
    expect(lunch[0].id).not.toBe("e-rice");
    expect(lunch.map((entry) => entry.foodName)).toEqual(["熟米饭", "熟鸡胸肉"]);
  });

  test("templatesFor 当天 dayType 在前", () => {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      templates: [
        { id: "rest", name: "休息", dayType: "rest", items: [{ foodName: "熟米饭", grams: 80, per100: RICE.per100 }] },
        { id: "train", name: "训练", dayType: "training", items: [{ foodName: "熟米饭", grams: 180, per100: RICE.per100 }] },
      ],
    });
    expect(templatesFor(useMealStore.getState()).map((item) => item.id)).toEqual(["train", "rest"]);
  });
});

describe("F1-05 编辑条目", () => {
  const today = "2026-08-16";
  const CHICKEN = { carbs: 0, protein: 25, fat: 4, kcal: 136 };
  const SNAP = freezeDayTarget(DEFAULT_PROFILE, "training");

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

  function seedRice() {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      persistState: "saved",
      entries: [{ id: "e-rice", dateKey: today, mealID: "lunch", foodName: "熟米饭", grams: 100, per100: RICE.per100 }],
      dayTargets: { [today]: SNAP },
    });
  }

  test("改克数同 id，不写 tombstone", () => {
    seedRice();
    useMealStore.getState().updateEntry("e-rice", { grams: 150 });
    const entry = useMealStore.getState().entries[0];
    expect(entry.id).toBe("e-rice");
    expect(entry.grams).toBe(150);
    expect(entry.foodName).toBe("熟米饭");
    expect(entry.dateKey).toBe(today);
    expect(useMealStore.getState().deletedEntryIDs).toEqual([]);
  });

  test("换食物必须成对带 per100，只改名被拒", () => {
    seedRice();
    useMealStore.getState().updateEntry("e-rice", { foodName: "熟鸡胸肉" });
    expect(useMealStore.getState().entries[0].foodName).toBe("熟米饭");
    expect(useMealStore.getState().persistState).toBe("saved");
    useMealStore.getState().updateEntry("e-rice", { foodName: "熟鸡胸肉", per100: CHICKEN });
    const entry = useMealStore.getState().entries[0];
    expect(entry.id).toBe("e-rice");
    expect(entry.foodName).toBe("熟鸡胸肉");
    expect(entry.per100).toEqual(CHICKEN);
    expect(entry.grams).toBe(100);
  });

  test("改餐次经 effectiveMealIdFor，非法落到方案第一餐", () => {
    seedRice();
    useMealStore.getState().updateEntry("e-rice", { mealID: "dinner" });
    expect(useMealStore.getState().entries[0].mealID).toBe("dinner");
    useMealStore.getState().updateEntry("e-rice", { mealID: "post" });
    expect(useMealStore.getState().entries[0].mealID).toBe("breakfast");
  });

  test("找不到 / 空名 / 0 克 / 空白 patch no-op，persist 保持 saved", () => {
    seedRice();
    useMealStore.getState().updateEntry("missing", { grams: 150 });
    useMealStore.getState().updateEntry("e-rice", { foodName: "   ", per100: CHICKEN });
    useMealStore.getState().updateEntry("e-rice", { grams: 0 });
    useMealStore.getState().updateEntry("e-rice", { grams: -10 });
    useMealStore.getState().updateEntry("e-rice", {});
    useMealStore.getState().updateEntry("e-rice", { grams: 100 });
    expect(useMealStore.getState().entries[0]).toEqual({
      id: "e-rice",
      dateKey: today,
      mealID: "lunch",
      foodName: "熟米饭",
      grams: 100,
      per100: RICE.per100,
    });
    expect(useMealStore.getState().persistState).toBe("saved");
  });

  test("合法改动标 dirty，写 portions，不重冻已有快照", () => {
    seedRice();
    useMealStore.setState({ serverURL: SERVER, syncState: "synced" });
    useMealStore.getState().updateEntry("e-rice", { grams: 180 });
    const state = useMealStore.getState();
    expect(state.syncState).toBe("dirty");
    expect(state.persistState).toBe("saving");
    expect(state.defaultPortions["米饭"]).toBe(180);
    expect(state.dayTargets[today]).toEqual(SNAP);
  });

  test("无快照的已有记录不补冻", () => {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      persistState: "saved",
      entries: [{ id: "e-rice", dateKey: today, mealID: "lunch", foodName: "熟米饭", grams: 100, per100: RICE.per100 }],
      dayTargets: {},
    });
    useMealStore.getState().updateEntry("e-rice", { grams: 150 });
    expect(useMealStore.getState().entries[0].grams).toBe(150);
    expect(useMealStore.getState().dayTargets).toEqual({});
  });
});

describe("F2-04 reminderPrefs", () => {
  const today = "2026-08-16";
  const nowMs = new Date(2026, 7, 16, 6, 0, 0, 0).getTime();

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

  test("init missing prefs → all off", () => {
    expect(useMealStore.getState().reminderPrefs).toEqual(DEFAULT_REMINDER_PREFS);
    expect(useMealStore.getState().reminderPrefs.mealEnabled.breakfast).toBe(false);
  });

  test("setReminderPrefs persists, does not touch profile, marks saving", () => {
    useMealStore.setState({ hydrated: true, persistState: "saved" });
    const next = {
      ...DEFAULT_REMINDER_PREFS,
      mealEnabled: { ...DEFAULT_REMINDER_PREFS.mealEnabled, breakfast: true },
    };
    useMealStore.getState().setReminderPrefs(next);
    const state = useMealStore.getState();
    expect(state.reminderPrefs.mealEnabled.breakfast).toBe(true);
    expect(state.profile).toEqual(DEFAULT_PROFILE);
    expect(state.persistState).toBe("saving");
  });

  test("setProfile 8-field rebuild does not drop reminderPrefs", () => {
    const next = {
      ...DEFAULT_REMINDER_PREFS,
      mealEnabled: { ...DEFAULT_REMINDER_PREFS.mealEnabled, lunch: true },
    };
    useMealStore.setState({ hydrated: true, reminderPrefs: next });
    useMealStore.getState().setProfile({ ...DEFAULT_PROFILE, weight: 80 });
    expect(useMealStore.getState().reminderPrefs.mealEnabled.lunch).toBe(true);
    expect(useMealStore.getState().profile.weight).toBe(80);
  });

  test("wipeAllData resets prefs to defaults", async () => {
    useMealStore.setState({
      hydrated: true,
      reminderPrefs: { ...DEFAULT_REMINDER_PREFS, mealEnabled: { ...DEFAULT_REMINDER_PREFS.mealEnabled, breakfast: true } },
    });
    await useMealStore.getState().wipeAllData();
    expect(useMealStore.getState().reminderPrefs).toEqual(DEFAULT_REMINDER_PREFS);
  });

  test("mealsForDate pending/none → REST_MEALS (no pre/post)", () => {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      setupCompleted: true,
      trainingDaysPerWeek: 4,
      dayTypes: {},
      dayTargets: {},
    });
    expect(mealsForDate(useMealStore.getState(), today).map((meal) => meal.id)).toEqual(["breakfast", "lunch", "dinner", "snack"]);
    useMealStore.setState({ profile: { ...DEFAULT_PROFILE, timing: "none" }, dayTypes: { [today]: "training" } });
    expect(mealsForDate(useMealStore.getState(), today).some((meal) => meal.id === "pre")).toBe(false);
  });

  test("mealsForDate 冻结天使用 snapshot.timing，未冻结天随当前 profile.timing 切换", () => {
    const frozenBeforeDinner = freezeDayTarget({ ...DEFAULT_PROFILE, timing: "beforeDinner" }, "training");
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      setupCompleted: true,
      profile: { ...DEFAULT_PROFILE, timing: "afterDinner" },
      dayTypes: { "2026-08-15": "training" },
      dayTargets: { [today]: frozenBeforeDinner },
    });
    expect(mealsForDate(useMealStore.getState(), today).some((meal) => meal.id === "pre")).toBe(true);
    expect(mealsForDate(useMealStore.getState(), "2026-08-15").some((meal) => meal.id === "post")).toBe(true);
    expect(mealsForDate(useMealStore.getState(), "2026-08-15").some((meal) => meal.id === "pre")).toBe(false);
  });

  test("mealsForDate breakfastEarly rest uses early rest breakfast share", () => {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      setupCompleted: true,
      profile: { ...DEFAULT_PROFILE, timing: "breakfastEarly" },
      dayTypes: { [today]: "rest" },
      dayTargets: {},
    });
    const breakfast = mealsForDate(useMealStore.getState(), today).find((meal) => meal.id === "breakfast");
    expect(breakfast?.carbShare).toBe(0.15);
  });

  test("opening breakfast switch queues a breakfast fire; addFood removes it", () => {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      setupCompleted: true,
      dayTypes: { [today]: "training" },
      reminderPrefs: { ...DEFAULT_REMINDER_PREFS, mealEnabled: { ...DEFAULT_REMINDER_PREFS.mealEnabled, breakfast: true } },
    });
    const queued = upcomingFiresFromStore(useMealStore.getState(), nowMs);
    expect(queued.some((fire) => fire.mealID === "breakfast" && fire.dateKey === today)).toBe(true);
    useMealStore.getState().addFood(RICE, 100, "breakfast");
    const after = upcomingFiresFromStore(useMealStore.getState(), nowMs);
    expect(after.some((fire) => fire.mealID === "breakfast" && fire.dateKey === today)).toBe(false);
  });
});

describe("F2-05 lastFeedback + hapticEnabled", () => {
  const today = "2026-08-16";
  const RICE_PER100 = RICE.per100;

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

  test("init hapticEnabled true; lastFeedback null; not in snapshot", () => {
    expect(useMealStore.getState().hapticEnabled).toBe(true);
    expect(useMealStore.getState().lastFeedback).toBeNull();
    const parsed = JSON.parse(useMealStore.getState().exportJSON());
    expect(parsed.hapticEnabled).toBe(true);
    expect(parsed.lastFeedback).toBeUndefined();
  });

  test("addFood 正克数写 lastFeedback logged", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today, dayTypes: { [today]: "training" } });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    const feedback = useMealStore.getState().lastFeedback;
    expect(feedback?.kind).toBe("logged");
    expect(typeof feedback?.atMs).toBe("number");
  });

  test("addFood grams<=0 不写 lastFeedback", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today, persistState: "saved" });
    useMealStore.getState().addFood(RICE, 0, "lunch");
    expect(useMealStore.getState().lastFeedback).toBeNull();
  });

  test("copyMealEntries / addEstimate / updateEntry 写 lastFeedback；空草稿不写", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today, dayTypes: { [today]: "training" } });
    useMealStore.getState().copyMealEntries("lunch", [], "copy");
    expect(useMealStore.getState().lastFeedback).toBeNull();

    useMealStore.getState().copyMealEntries("lunch", [{ foodName: "熟米饭", grams: 100, per100: RICE_PER100 }], "copy");
    expect(useMealStore.getState().lastFeedback?.kind).toBe("logged");
    useMealStore.setState({ lastFeedback: null });

    useMealStore.getState().addEstimate(
      {
        name: "便当",
        grams: 100,
        carbs: 30,
        protein: 2.6,
        fat: 0.3,
        kcal: 133,
        confidence: "high",
        note: "",
        ingredients: [{ name: "熟米饭", grams: 100, carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 }],
      },
      "lunch",
      [false],
    );
    expect(useMealStore.getState().lastFeedback?.kind).toBe("logged");

    const id = useMealStore.getState().entries[0].id;
    useMealStore.setState({ lastFeedback: null });
    useMealStore.getState().updateEntry(id, { grams: 180 });
    expect(useMealStore.getState().lastFeedback?.kind).toBe("logged");
    useMealStore.setState({ lastFeedback: null, persistState: "saved" });
    useMealStore.getState().updateEntry(id, { grams: 180 });
    expect(useMealStore.getState().lastFeedback).toBeNull();
    expect(useMealStore.getState().persistState).toBe("saved");
  });

  test("removeEntry / setReminderPrefs / toggleFavorite 不写 lastFeedback", () => {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      persistState: "saved",
      entries: [{ id: "e1", dateKey: today, mealID: "lunch", foodName: "熟米饭", grams: 100, per100: RICE_PER100 }],
    });
    useMealStore.getState().removeEntry("e1");
    expect(useMealStore.getState().lastFeedback).toBeNull();
    useMealStore.getState().toggleFavorite("熟米饭");
    expect(useMealStore.getState().lastFeedback).toBeNull();
    useMealStore.getState().setReminderPrefs({
      ...DEFAULT_REMINDER_PREFS,
      mealEnabled: { ...DEFAULT_REMINDER_PREFS.mealEnabled, breakfast: true },
    });
    expect(useMealStore.getState().lastFeedback).toBeNull();
  });

  test("pending 未冻仍 logged", () => {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      setupCompleted: true,
      trainingDaysPerWeek: 4,
      dayTypes: {},
      dayTargets: {},
    });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    expect(useMealStore.getState().dayTargets[today]).toBeUndefined();
    expect(useMealStore.getState().lastFeedback?.kind).toBe("logged");
  });

  test("null→inRange 为 enteredRange；已 inRange 再记 logged", () => {
    const snap = freezeDayTarget(DEFAULT_PROFILE, "training");
    const bandFood = {
      id: "band",
      name: "测试餐",
      category: "主食",
      per100: { carbs: 0, protein: snap.target.protein, fat: 0, kcal: snap.target.kcal },
    };
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      setupCompleted: true,
      dayTypes: { [today]: "training" },
      dayTargets: { [today]: snap },
    });
    useMealStore.getState().addFood(bandFood, 100, "lunch");
    expect(useMealStore.getState().lastFeedback?.kind).toBe("enteredRange");
    useMealStore.getState().addFood(RICE, 100, "dinner");
    expect(useMealStore.getState().lastFeedback?.kind).toBe("logged");
  });

  test("persist error 清成功句", async () => {
    useMealStore.setState({ hydrated: true, selectedDate: today, dayTypes: { [today]: "training" } });
    mockJsonStore.write.mockImplementation((key: string) =>
      key === STATE_KEY ? Promise.reject(new Error("disk full")) : Promise.resolve(),
    );
    useMealStore.getState().addFood(RICE, 100, "lunch");
    expect(useMealStore.getState().lastFeedback).not.toBeNull();
    await flush();
    expect(useMealStore.getState().persistState).toBe("error");
    expect(useMealStore.getState().lastFeedback).toBeNull();
  });

  test("FEEDBACK_DISMISS_MS 后清空", async () => {
    jest.useFakeTimers();
    try {
      useMealStore.setState({ hydrated: true, selectedDate: today, dayTypes: { [today]: "training" } });
      useMealStore.getState().addFood(RICE, 100, "lunch");
      expect(useMealStore.getState().lastFeedback).not.toBeNull();
      await act(async () => {
        jest.advanceTimersByTime(2499);
      });
      expect(useMealStore.getState().lastFeedback).not.toBeNull();
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      expect(useMealStore.getState().lastFeedback).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  test("hydrate 缺字段 → true；显式 false 保留", async () => {
    mockJsonStore.read.mockImplementation((key: string) => {
      if (key === STATE_KEY) {
        return Promise.resolve(
          JSON.stringify({
            profile: DEFAULT_PROFILE,
            entries: [],
            customFoods: [],
            dayTypes: {},
            dayTargets: {},
            deletedEntryIDs: [],
            deletedFoodIDs: [],
          }),
        );
      }
      return Promise.resolve(null);
    });
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().hapticEnabled).toBe(true);

    resetStore();
    mockJsonStore.read.mockImplementation((key: string) => {
      if (key === STATE_KEY) {
        return Promise.resolve(
          JSON.stringify({
            profile: DEFAULT_PROFILE,
            entries: [],
            customFoods: [],
            dayTypes: {},
            dayTargets: {},
            deletedEntryIDs: [],
            deletedFoodIDs: [],
            hapticEnabled: false,
          }),
        );
      }
      return Promise.resolve(null);
    });
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().hapticEnabled).toBe(false);
  });

  test("init themeId warm-green; hydrate missing → default; explicit kept", async () => {
    expect(useMealStore.getState().themeId).toBe("warm-green");
    mockJsonStore.read.mockImplementation((key: string) => {
      if (key === STATE_KEY) {
        return Promise.resolve(
          JSON.stringify({
            profile: DEFAULT_PROFILE,
            entries: [],
            customFoods: [],
            dayTypes: {},
            dayTargets: {},
            deletedEntryIDs: [],
            deletedFoodIDs: [],
          }),
        );
      }
      return Promise.resolve(null);
    });
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().themeId).toBe("warm-green");

    resetStore();
    mockJsonStore.read.mockImplementation((key: string) => {
      if (key === STATE_KEY) {
        return Promise.resolve(
          JSON.stringify({
            profile: DEFAULT_PROFILE,
            entries: [],
            customFoods: [],
            dayTypes: {},
            dayTargets: {},
            deletedEntryIDs: [],
            deletedFoodIDs: [],
            themeId: "navy",
          }),
        );
      }
      return Promise.resolve(null);
    });
    await useMealStore.getState().hydrate();
    expect(useMealStore.getState().themeId).toBe("navy");
  });

  test("setThemeId 写盘且不进 profile；wipe 回到暖绿", async () => {
    useMealStore.setState({ hydrated: true, persistState: "saved" });
    useMealStore.getState().setThemeId("charcoal");
    expect(useMealStore.getState().themeId).toBe("charcoal");
    expect(useMealStore.getState().profile).toEqual(DEFAULT_PROFILE);
    expect(useMealStore.getState().persistState).toBe("saving");
    await flush();
    const written = mockJsonStore.write.mock.calls.find((call) => call[0] === STATE_KEY)?.[1] as string;
    expect(JSON.parse(written).themeId).toBe("charcoal");
    await useMealStore.getState().wipeAllData();
    expect(useMealStore.getState().themeId).toBe("warm-green");
  });

  test("setHapticEnabled false 写盘且不进 profile；wipe 回到开", async () => {
    useMealStore.setState({ hydrated: true, persistState: "saved" });
    useMealStore.getState().setHapticEnabled(false);
    expect(useMealStore.getState().hapticEnabled).toBe(false);
    expect(useMealStore.getState().profile).toEqual(DEFAULT_PROFILE);
    expect(useMealStore.getState().persistState).toBe("saving");
    await flush();
    const written = mockJsonStore.write.mock.calls.find((call) => call[0] === STATE_KEY)?.[1] as string;
    expect(JSON.parse(written).hapticEnabled).toBe(false);
    await useMealStore.getState().wipeAllData();
    expect(useMealStore.getState().hapticEnabled).toBe(true);
    expect(useMealStore.getState().lastFeedback).toBeNull();
  });
});

describe("F3-01 weightLogs", () => {
  const today = "2026-08-16";
  const monday = "2026-08-10";

  beforeEach(() => {
    resetStore();
    jest.clearAllMocks();
    mockJsonStore.read.mockResolvedValue(null);
    mockJsonStore.write.mockResolvedValue(undefined);
    mockTokenStore.read.mockResolvedValue(null);
    jest.useFakeTimers();
    jest.setSystemTime(new Date(`${today}T10:00:00`));
  });

  afterEach(async () => {
    jest.useRealTimers();
    await flush();
  });

  test("init empty logs; dismissed not in snapshot", () => {
    expect(useMealStore.getState().weightLogs).toEqual([]);
    expect(useMealStore.getState().deletedWeightDates).toEqual([]);
    expect(useMealStore.getState().dismissedWeighAskDate).toBeNull();
    const parsed = JSON.parse(useMealStore.getState().exportJSON());
    expect(parsed.weightLogs).toEqual([]);
    expect(parsed.deletedWeightDates).toEqual([]);
    expect(parsed.dismissedWeighAskDate).toBeUndefined();
  });

  test("upsert latest date writes log and syncs profile.weight", () => {
    useMealStore.setState({ hydrated: true, persistState: "saved" });
    useMealStore.getState().upsertWeightLog({ dateKey: today, kg: 74.2 });
    expect(useMealStore.getState().weightLogs).toEqual([{ dateKey: today, kg: 74.2, source: "manual" }]);
    expect(useMealStore.getState().profile.weight).toBe(74.2);
    expect(useMealStore.getState().persistState).toBe("saving");
  });

  test("backfill older date does not clobber profile when a later log exists", () => {
    useMealStore.setState({
      hydrated: true,
      persistState: "saved",
      profile: { ...DEFAULT_PROFILE, weight: 80 },
      weightLogs: [{ dateKey: today, kg: 74, source: "manual" }],
    });
    useMealStore.getState().upsertWeightLog({ dateKey: monday, kg: 70 });
    expect(useMealStore.getState().weightLogs).toEqual([
      { dateKey: monday, kg: 70, source: "manual" },
      { dateKey: today, kg: 74, source: "manual" },
    ]);
    expect(useMealStore.getState().profile.weight).toBe(80);
  });

  test("setProfile weight does not write logs", () => {
    useMealStore.setState({ hydrated: true, persistState: "saved", weightLogs: [{ dateKey: monday, kg: 72, source: "manual" }] });
    useMealStore.getState().setProfile({ ...DEFAULT_PROFILE, weight: 80 });
    expect(useMealStore.getState().profile.weight).toBe(80);
    expect(useMealStore.getState().weightLogs).toEqual([{ dateKey: monday, kg: 72, source: "manual" }]);
  });

  test("empty logs do not block addFood", () => {
    useMealStore.setState({ hydrated: true, selectedDate: today, dayTypes: { [today]: "training" } });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    expect(useMealStore.getState().entries).toHaveLength(1);
    expect(useMealStore.getState().weightLogs).toEqual([]);
  });

  test("future date and invalid kg are no-ops", () => {
    useMealStore.setState({ hydrated: true, persistState: "saved" });
    useMealStore.getState().upsertWeightLog({ dateKey: "2026-08-17", kg: 74 });
    useMealStore.getState().upsertWeightLog({ dateKey: today, kg: 29 });
    useMealStore.getState().upsertWeightLog({ dateKey: "nope", kg: 74 });
    expect(useMealStore.getState().weightLogs).toEqual([]);
    expect(useMealStore.getState().persistState).toBe("saved");
    expect(useMealStore.getState().profile.weight).toBe(DEFAULT_PROFILE.weight);
  });

  test("remove latest falls back; remove last keeps profile", () => {
    useMealStore.setState({
      hydrated: true,
      persistState: "saved",
      profile: { ...DEFAULT_PROFILE, weight: 74 },
      weightLogs: [
        { dateKey: monday, kg: 72, source: "manual" },
        { dateKey: today, kg: 74, source: "manual" },
      ],
    });
    useMealStore.getState().removeWeightLog(today);
    expect(useMealStore.getState().weightLogs).toEqual([{ dateKey: monday, kg: 72, source: "manual" }]);
    expect(useMealStore.getState().profile.weight).toBe(72);
    expect(useMealStore.getState().deletedWeightDates).toEqual([today]);
    useMealStore.getState().removeWeightLog(monday);
    expect(useMealStore.getState().weightLogs).toEqual([]);
    expect(useMealStore.getState().profile.weight).toBe(72);
  });

  test("re-upsert of a deleted date clears tombstone", () => {
    useMealStore.setState({
      hydrated: true,
      persistState: "saved",
      weightLogs: [{ dateKey: today, kg: 74, source: "manual" }],
    });
    useMealStore.getState().removeWeightLog(today);
    useMealStore.getState().upsertWeightLog({ dateKey: today, kg: 73.5 });
    expect(useMealStore.getState().weightLogs).toEqual([{ dateKey: today, kg: 73.5, source: "manual" }]);
    expect(useMealStore.getState().deletedWeightDates).toEqual([]);
  });

  test("dismissWeighAsk is session-only; wipe clears logs", async () => {
    useMealStore.setState({ hydrated: true, persistState: "saved" });
    useMealStore.getState().upsertWeightLog({ dateKey: today, kg: 74 });
    useMealStore.getState().dismissWeighAsk();
    expect(useMealStore.getState().dismissedWeighAskDate).toBe(today);
    await useMealStore.getState().wipeAllData();
    expect(useMealStore.getState().weightLogs).toEqual([]);
    expect(useMealStore.getState().deletedWeightDates).toEqual([]);
    expect(useMealStore.getState().dismissedWeighAskDate).toBeNull();
  });
});

describe("F3-02 weekSummaryFor", () => {
  const today = "2026-08-16";

  beforeEach(() => {
    resetStore();
    jest.useFakeTimers();
    jest.setSystemTime(new Date(`${today}T10:00:00`));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("derived report does not persist a week object", () => {
    useMealStore.setState({
      hydrated: true,
      persistState: "saved",
      setupCompleted: true,
      entries: [
        {
          id: "e1",
          dateKey: today,
          mealID: "lunch",
          foodName: "熟米饭",
          grams: 100,
          per100: RICE.per100 ?? { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 },
        },
      ],
    });
    const week = weekSummaryFor(useMealStore.getState());
    expect(week.loggedDays).toBe(1);
    expect(week.endDate).toBe(today);
    const parsed = JSON.parse(useMealStore.getState().exportJSON());
    expect(parsed.weekSummary).toBeUndefined();
    expect(useMealStore.getState().persistState).toBe("saved");
  });

  test("addCustomFood 去重同名食材并写 tombstone", () => {
    const oat = { carbs: 60, protein: 13, fat: 7, kcal: 379 };
    const oatFixed = { carbs: 60, protein: 15, fat: 7, kcal: 379 };
    useMealStore.setState({
      hydrated: true,
      customFoods: [{ id: "c1", name: "燕麦碗", category: "我的食材", per100: oat }],
    });
    useMealStore.getState().addCustomFood("  燕麦碗  ", "我的食材", oatFixed);
    const { customFoods, deletedFoodIDs } = useMealStore.getState();
    expect(customFoods).toHaveLength(1);
    expect(customFoods[0].name).toBe("燕麦碗");
    expect(customFoods[0].per100).toEqual(oatFixed);
    expect(deletedFoodIDs).toContain("c1");
  });
});

describe("回归：服务端空对象与并发/部分配对护栏", () => {
  beforeEach(() => {
    resetStore();
    jest.clearAllMocks();
    mockJsonStore.read.mockResolvedValue(null);
    mockJsonStore.write.mockResolvedValue(undefined);
    mockJsonStore.remove.mockResolvedValue(undefined);
    mockTokenStore.read.mockResolvedValue("token");
    mockTokenStore.delete.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await flush();
  });

  test("syncNow 兼容真实服务端新库返回的空对象 state: {}", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "dirty" });
    useMealStore.getState().addFood(RICE, 100, "lunch");
    mockFetchState.mockResolvedValue({ version: 0, state: {}, updatedAt: "2026-08-26T00:00:00Z" });
    mockPushState.mockResolvedValue({ version: 1, state: {}, updatedAt: "2026-08-26T00:00:01Z" });
    await expect(useMealStore.getState().syncNow()).resolves.toBeUndefined();
    expect(useMealStore.getState().syncState).toBe("synced");
    expect(useMealStore.getState().entries).toHaveLength(1);
  });

  test("并发调用 syncNow 共享单飞 Promise，不双发 PUT", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "dirty" });
    let resolveFetch!: (val: unknown) => void;
    mockFetchState.mockReturnValue(new Promise((resolve) => { resolveFetch = resolve; }));
    mockPushState.mockResolvedValue({ version: 1, state: null, updatedAt: null });
    const first = useMealStore.getState().syncNow();
    const second = useMealStore.getState().syncNow();
    await Promise.resolve();
    resolveFetch({ version: 0, state: null, updatedAt: null });
    await Promise.all([first, second]);
    expect(mockFetchState).toHaveBeenCalledTimes(1);
    expect(mockPushState).toHaveBeenCalledTimes(1);
  });

  test("pair 鉴权成功但首次同步失败时保留已配对态并返回 null", async () => {
    useMealStore.setState({ hydrated: true, serverURL: "" });
    (ServerAPI.pair as jest.Mock).mockResolvedValue(undefined);
    mockFetchState.mockRejectedValue(new Error("网络抖动"));
    const code = await useMealStore.getState().pair(`${SERVER}/`, "123456789012");
    expect(code).toBeNull();
    expect(useMealStore.getState().serverURL).toBe(SERVER);
    expect(useMealStore.getState().syncState).toBe("error");
    expect(useMealStore.getState().syncMessage).toBe("网络抖动");
  });

  test("importState 过滤已被 tombstone 标记的模板与称重日期", () => {
    useMealStore.setState({ hydrated: true });
    const backup = JSON.stringify({
      profile: DEFAULT_PROFILE,
      entries: [],
      templates: [
        { id: "t-keep", name: "保留", dayType: "training", items: [{ foodName: "熟米饭", grams: 100, per100: RICE.per100 }] },
        { id: "t-del", name: "已删", dayType: "rest", items: [{ foodName: "熟米饭", grams: 100, per100: RICE.per100 }] },
      ],
      deletedTemplateIDs: ["t-del"],
      weightLogs: [
        { dateKey: "2026-08-15", kg: 72, source: "manual" },
        { dateKey: "2026-08-16", kg: 71.5, source: "manual" },
      ],
      deletedWeightDates: ["2026-08-15"],
    });
    expect(useMealStore.getState().importState(backup)).toEqual({ ok: true });
    expect(useMealStore.getState().templates.map((t) => t.id)).toEqual(["t-keep"]);
    expect(useMealStore.getState().weightLogs.map((w) => w.dateKey)).toEqual(["2026-08-16"]);
  });
});

describe("F3-04 planVersions", () => {
  const today = "2026-08-22";

  beforeEach(() => {
    resetStore();
    jest.useFakeTimers();
    jest.setSystemTime(new Date(`${today}T10:00:00`));
    jest.clearAllMocks();
    mockJsonStore.read.mockResolvedValue(null);
    mockJsonStore.write.mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("setProfile changing goal/timing appends a version and keeps frozen dayTargets", () => {
    const snapshot = freezeDayTarget(DEFAULT_PROFILE, "training");
    useMealStore.setState({
      hydrated: true,
      persistState: "saved",
      dayTargets: { [today]: snapshot },
      entries: [{ id: "e1", dateKey: today, mealID: "lunch", foodName: "熟米饭", grams: 100, per100: RICE.per100 }],
    });
    const next = { ...DEFAULT_PROFILE, timing: "none" as const };
    useMealStore.getState().setProfile(next);
    const state = useMealStore.getState();
    expect(state.profile.timing).toBe("none");
    expect(state.planVersions).toHaveLength(1);
    expect(state.planVersions[0]).toMatchObject({
      effectiveDate: today,
      goal: "cut",
      timing: "none",
      planLabel: planLabelFor(next),
      reason: "手动调整方案",
    });
    expect(state.dayTargets[today]).toEqual(snapshot);
  });

  test("setProfile weight-only does not append a version", () => {
    useMealStore.setState({ hydrated: true, persistState: "saved" });
    useMealStore.getState().setProfile({ ...DEFAULT_PROFILE, weight: 75 });
    expect(useMealStore.getState().profile.weight).toBe(75);
    expect(useMealStore.getState().planVersions).toEqual([]);
  });

  test("completeSetup does not write a version", () => {
    useMealStore.setState({ hydrated: true, persistState: "saved", setupCompleted: false });
    useMealStore.getState().completeSetup({
      profile: { ...DEFAULT_PROFILE, timing: "none" },
      trainingDaysPerWeek: 4,
    });
    expect(useMealStore.getState().setupCompleted).toBe(true);
    expect(useMealStore.getState().planVersions).toEqual([]);
  });

  test("same profile setProfile does not append", () => {
    useMealStore.setState({ hydrated: true, persistState: "saved" });
    useMealStore.getState().setProfile(DEFAULT_PROFILE);
    expect(useMealStore.getState().planVersions).toEqual([]);
  });
});

describe("F3-05 entry source", () => {
  const today = "2026-08-22";
  const estimate = {
    name: "便当",
    grams: 100,
    carbs: 30,
    protein: 2.6,
    fat: 0.3,
    kcal: 133,
    confidence: "high" as const,
    note: "",
    ingredients: [{ name: "熟米饭", grams: 100, carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 }],
  };

  beforeEach(() => {
    resetStore();
    jest.clearAllMocks();
    mockJsonStore.read.mockResolvedValue(null);
    mockJsonStore.write.mockResolvedValue(undefined);
    mockTokenStore.read.mockResolvedValue(null);
    useMealStore.setState({ hydrated: true, selectedDate: today, persistState: "saved" });
  });

  afterEach(async () => {
    await flush();
  });

  test("addFood writes manual", () => {
    useMealStore.getState().addFood(RICE, 100, "lunch");
    expect(useMealStore.getState().entries[0].source).toBe("manual");
  });

  test("addEstimate writes ai", () => {
    useMealStore.getState().addEstimate(estimate, "lunch", [false]);
    expect(useMealStore.getState().entries[0].source).toBe("ai");
  });

  test("copyMealEntries writes the given source", () => {
    useMealStore.getState().copyMealEntries("lunch", [{ foodName: "熟米饭", grams: 100, per100: RICE.per100 }], "copy");
    expect(useMealStore.getState().entries[0].source).toBe("copy");
    useMealStore.getState().copyMealEntries("dinner", [{ foodName: "熟米饭", grams: 80, per100: RICE.per100 }], "template");
    expect(useMealStore.getState().entries.map((entry) => entry.source)).toEqual(["copy", "template"]);
  });

  test("updateEntry grams keeps ai origin", () => {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      persistState: "saved",
      entries: [
        {
          id: "e-ai",
          dateKey: today,
          mealID: "lunch",
          foodName: "熟米饭",
          grams: 100,
          per100: RICE.per100,
          source: "ai",
        },
      ],
    });
    useMealStore.getState().updateEntry("e-ai", { grams: 150 });
    expect(useMealStore.getState().entries[0].grams).toBe(150);
    expect(useMealStore.getState().entries[0].source).toBe("ai");
  });
});

describe("F3-05 entry original", () => {
  const today = "2026-08-22";
  const rice = { name: "熟米饭", grams: 100, carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 };
  const estimate = {
    name: "便当",
    grams: 100,
    carbs: 30,
    protein: 2.6,
    fat: 0.3,
    kcal: 133,
    confidence: "high" as const,
    note: "",
    ingredients: [rice],
  };

  beforeEach(() => {
    resetStore();
    jest.clearAllMocks();
    mockJsonStore.read.mockResolvedValue(null);
    mockJsonStore.write.mockResolvedValue(undefined);
    mockTokenStore.read.mockResolvedValue(null);
    useMealStore.setState({ hydrated: true, selectedDate: today, persistState: "saved" });
  });

  afterEach(async () => {
    await flush();
  });

  test("addEstimate with original snapshots server grams", () => {
    const edited = {
      ...estimate,
      grams: 150,
      ingredients: [{ ...rice, grams: 150, carbs: 45, protein: 3.9, fat: 0.45, kcal: 199.5 }],
    };
    useMealStore.getState().addEstimate(edited, "lunch", [false], estimate);
    const entry = useMealStore.getState().entries[0];
    expect(entry.grams).toBe(150);
    expect(entry.source).toBe("ai");
    expect(entry.original?.foodName).toBe("熟米饭");
    expect(entry.original?.grams).toBe(100);
  });

  test("addEstimate without original omits the field", () => {
    useMealStore.getState().addEstimate(estimate, "lunch", [false]);
    expect(useMealStore.getState().entries[0].original).toBeUndefined();
  });

  test("invalid original ingredient omits the field", () => {
    useMealStore.getState().addEstimate(estimate, "lunch", [false], {
      ...estimate,
      ingredients: [{ ...rice, name: "   " }],
    });
    expect(useMealStore.getState().entries[0].original).toBeUndefined();
  });

  test("updateEntry grams keeps original snapshot", () => {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      persistState: "saved",
      entries: [
        {
          id: "e-ai",
          dateKey: today,
          mealID: "lunch",
          foodName: "熟米饭",
          grams: 100,
          per100: RICE.per100,
          source: "ai",
          original: { foodName: "熟米饭", grams: 100, per100: RICE.per100 },
        },
      ],
    });
    useMealStore.getState().updateEntry("e-ai", { grams: 150 });
    const entry = useMealStore.getState().entries[0];
    expect(entry.grams).toBe(150);
    expect(entry.original?.grams).toBe(100);
    expect(entry.original?.foodName).toBe("熟米饭");
  });

  test("addFood has no original", () => {
    useMealStore.getState().addFood(RICE, 100, "lunch");
    expect(useMealStore.getState().entries[0].original).toBeUndefined();
  });
});

describe("自定义食材编辑", () => {
  const today = "2026-08-16";
  const OAT = { carbs: 60, protein: 13, fat: 7, kcal: 379 };
  const OAT_FIXED = { carbs: 60, protein: 15, fat: 7, kcal: 387 };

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

  function seedOat() {
    useMealStore.setState({
      hydrated: true,
      selectedDate: today,
      persistState: "saved",
      customFoods: [{ id: "c1", name: "燕麦碗", category: "我的食材", per100: OAT }],
      entries: [{ id: "e1", dateKey: today, mealID: "lunch", foodName: "燕麦碗", grams: 100, per100: OAT }],
    });
  }

  test("改 per100 同 id，历史条目快照不动", () => {
    seedOat();
    useMealStore.getState().updateCustomFood("c1", "燕麦碗", OAT_FIXED);
    const food = useMealStore.getState().customFoods[0];
    expect(food.id).toBe("c1");
    expect(food.per100).toEqual(OAT_FIXED);
    expect(useMealStore.getState().entries[0].per100).toEqual(OAT);
    expect(useMealStore.getState().deletedFoodIDs).toEqual([]);
  });

  test("改名同 id，收藏和默认份量跟到新 key", () => {
    seedOat();
    useMealStore.setState({ favorites: { 燕麦碗: true }, defaultPortions: { 燕麦碗: 180 } });
    useMealStore.getState().updateCustomFood("c1", "隔夜燕麦", OAT);
    const state = useMealStore.getState();
    expect(state.customFoods).toHaveLength(1);
    expect(state.customFoods[0].id).toBe("c1");
    expect(state.customFoods[0].name).toBe("隔夜燕麦");
    expect(state.favorites["隔夜燕麦"]).toBe(true);
    expect(state.favorites["燕麦碗"]).toBe(false);
    expect(state.defaultPortions["隔夜燕麦"]).toBe(180);
    expect(state.entries[0].foodName).toBe("燕麦碗");
  });

  test("改成已有同名自定义则覆盖对方并写 tombstone", () => {
    seedOat();
    useMealStore.setState({
      customFoods: [
        { id: "c1", name: "燕麦碗", category: "我的食材", per100: OAT },
        { id: "c2", name: "隔夜燕麦", category: "我的食材", per100: { carbs: 50, protein: 10, fat: 5, kcal: 300 } },
      ],
    });
    useMealStore.getState().updateCustomFood("c1", "隔夜燕麦", OAT_FIXED);
    const state = useMealStore.getState();
    expect(state.customFoods).toHaveLength(1);
    expect(state.customFoods[0].id).toBe("c1");
    expect(state.customFoods[0].name).toBe("隔夜燕麦");
    expect(state.customFoods[0].per100).toEqual(OAT_FIXED);
    expect(state.deletedFoodIDs).toEqual(["c2"]);
  });

  test("kcal 为 0 且宏量有值时保存补热量", () => {
    seedOat();
    useMealStore.setState({
      customFoods: [{ id: "c1", name: "燕麦碗", category: "我的食材", per100: { carbs: 60, protein: 13, fat: 7, kcal: 0 } }],
    });
    useMealStore.getState().updateCustomFood("c1", "燕麦碗", { carbs: 60, protein: 13, fat: 7, kcal: 0 });
    expect(useMealStore.getState().customFoods[0].per100.kcal).toBe(60 * 4 + 13 * 4 + 7 * 9);
  });

  test("找不到 / 空名 / 同值 no-op，persist 保持 saved", () => {
    seedOat();
    useMealStore.getState().updateCustomFood("missing", "燕麦碗", OAT_FIXED);
    useMealStore.getState().updateCustomFood("c1", "   ", OAT_FIXED);
    useMealStore.getState().updateCustomFood("c1", "燕麦碗", OAT);
    expect(useMealStore.getState().customFoods[0]).toEqual({
      id: "c1",
      name: "燕麦碗",
      category: "我的食材",
      per100: OAT,
    });
    expect(useMealStore.getState().persistState).toBe("saved");
  });
});



