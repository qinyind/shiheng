/// <reference types="jest" />
import { act } from "@testing-library/react-native";
import { STATE_KEY, jsonStore, tokenStore } from "../api/persist";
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
  useMealStore.setState(initialMealState, true);
}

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
});
