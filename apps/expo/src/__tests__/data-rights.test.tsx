/// <reference types="jest" />
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import DataRightsScreen from "../app/data-rights";
import { useMealStore } from "../store/mealStore";
import * as ServerAPI from "../api/serverClient";
import { jsonStore, tokenStore } from "../api/persist";

jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(() => Promise.resolve(null)),
    setItem: jest.fn(() => Promise.resolve()),
    removeItem: jest.fn(() => Promise.resolve()),
  },
}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}));

const mockBack = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: mockBack, replace: jest.fn() }),
  useFocusEffect: (effect: () => void) => effect(),
  usePathname: () => "/data-rights",
}));

jest.mock("../api/persist", () => ({
  TOKEN_KEY: "meal-meter-device-token",
  SERVER_URL_KEY: "meal-meter-server-url",
  STATE_KEY: "meal-meter-native-state-v1",
  WEB_STATE_KEY: "meal-meter-state-v1",
  IOS_TIP_KEY: "meal-meter-ios-tip",
  jsonStore: { read: jest.fn(), write: jest.fn(), remove: jest.fn() },
  tokenStore: { read: jest.fn(), save: jest.fn(), delete: jest.fn() },
}));

jest.mock("../api/serverClient", () => {
  class ServerAPIError extends Error {
    code: string;
    constructor(message: string, code = "server") {
      super(message);
      this.code = code;
    }
    static notPaired() {
      return new ServerAPIError("尚未配对服务器", "notPaired");
    }
    static server(message: string) {
      return new ServerAPIError(message, "server");
    }
  }
  return {
    ServerAPIError,
    listDevices: jest.fn(),
    revokeDevice: jest.fn(),
    deleteServerData: jest.fn(),
    clearAiCache: jest.fn(),
  };
});

const mockListDevices = ServerAPI.listDevices as jest.Mock;
const mockRevokeDevice = ServerAPI.revokeDevice as jest.Mock;
const mockClearAiCache = ServerAPI.clearAiCache as jest.Mock;
const mockDeleteServerData = ServerAPI.deleteServerData as jest.Mock;
const mockJsonStore = jsonStore as unknown as { read: jest.Mock; write: jest.Mock; remove: jest.Mock };
const mockTokenStore = tokenStore as unknown as { read: jest.Mock; save: jest.Mock; delete: jest.Mock };

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const SERVER = "https://server.test";
const SAFE_AREA_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

function renderDataRights() {
  return render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <DataRightsScreen />
    </SafeAreaProvider>,
  );
}

const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.setState(initialMealState, true);
}

describe("数据与隐私", () => {
  beforeEach(() => {
    mockBack.mockClear();
    // store 的 setState 触发 subscribe 写盘，需在 resetStore 前让 jsonStore.write 可 resolve。
    mockJsonStore.write.mockResolvedValue(undefined);
    mockJsonStore.read.mockResolvedValue(null);
    mockTokenStore.read.mockResolvedValue(null);
    resetStore();
    jest.clearAllMocks();
    mockListDevices.mockResolvedValue([]);
    mockRevokeDevice.mockResolvedValue(undefined);
    mockClearAiCache.mockResolvedValue({ analysesCleared: 0 });
    mockDeleteServerData.mockResolvedValue({ states: 1, analyses: 0, usage: 0, devicesRevoked: 1 });
  });

  afterEach(async () => {
    await flush();
  });

  test("渲染六个卡片标题", async () => {
    await renderDataRights();
    expect(screen.getByText("导出备份")).toBeTruthy();
    expect(screen.getByText("导入恢复")).toBeTruthy();
    expect(screen.getByText("已配对设备")).toBeTruthy();
    expect(screen.getByText("删除本机与服务器数据")).toBeTruthy();
    expect(screen.getByText("清除 AI 识别缓存")).toBeTruthy();
    expect(screen.getByText("AI 用途与保留")).toBeTruthy();
  });

  test("未配对：设备卡显示提示，清除缓存禁用", async () => {
    useMealStore.setState({ hydrated: true, serverURL: "", syncState: "local" });
    await renderDataRights();
    expect(screen.getByText("请先配对服务器查看设备。")).toBeTruthy();
    expect(screen.getByLabelText("打开清除缓存确认")).toBeDisabled();
  });

  test("删除全部数据：确认 Modal 标签正确，取消不发请求", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    await renderDataRights();
    await fireEvent.press(screen.getByLabelText("打开删除确认"));
    expect(screen.getByText("将删除本机全部记录、服务器存档，并撤销所有设备令牌（含本机），本机将回到未配对初始状态。此操作不可恢复。")).toBeTruthy();
    await fireEvent.press(screen.getByText("取消"));
    expect(mockDeleteServerData).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
  });

  test("删除全部数据：确认后调用 wipeAllData 并返回", async () => {
    useMealStore.setState({
      hydrated: true,
      serverURL: SERVER,
      entries: [{ id: "e1", dateKey: "2026-08-16", mealID: "lunch", foodName: "米饭", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } }],
      syncState: "synced",
    });
    mockDeleteServerData.mockResolvedValue({ states: 1, analyses: 0, usage: 0, devicesRevoked: 1 });
    await renderDataRights();
    await fireEvent.press(screen.getByLabelText("打开删除确认"));
    await fireEvent.press(screen.getByLabelText("删除全部数据"));
    await flush();
    expect(mockDeleteServerData).toHaveBeenCalledWith(SERVER);
    expect(mockBack).toHaveBeenCalled();
    expect(useMealStore.getState().entries).toEqual([]);
    expect(useMealStore.getState().serverURL).toBe("");
  });

  test("已配对设备：撤销非当前设备发请求并反馈", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    mockListDevices.mockResolvedValue([
      { id: "d1", deviceName: "iPhone", createdAt: "2026-08-01", lastUsedAt: "2026-08-10", current: true },
      { id: "d2", deviceName: "Web 浏览器", createdAt: "2026-08-02", lastUsedAt: "2026-08-11", current: false },
    ]);
    mockRevokeDevice.mockResolvedValue(undefined);
    await renderDataRights();
    await fireEvent.press(screen.getByLabelText("刷新设备列表"));
    await flush();
    expect(screen.getByText("iPhone · 当前设备")).toBeTruthy();
    expect(screen.getByText("Web 浏览器")).toBeTruthy();
    expect(screen.getByLabelText("撤销设备 iPhone")).toBeDisabled();
    await fireEvent.press(screen.getByLabelText("撤销设备 Web 浏览器"));
    expect(mockRevokeDevice).toHaveBeenCalledWith(SERVER, "d2");
  });

  test("清除缓存：确认后调用 clearAiCache 并反馈", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    mockClearAiCache.mockResolvedValue({ analysesCleared: 3 });
    await renderDataRights();
    await fireEvent.press(screen.getByLabelText("打开清除缓存确认"));
    await fireEvent.press(screen.getByLabelText("清除缓存"));
    await flush();
    expect(mockClearAiCache).toHaveBeenCalledWith(SERVER);
    expect(screen.getByText("已清除 3 条识别缓存")).toBeTruthy();
  });

  test("已配对时挂载自动拉取设备列表", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    mockListDevices.mockResolvedValue([
      { id: "d1", deviceName: "Mac Web", createdAt: "2026-08-01", lastUsedAt: "2026-08-12", current: true },
    ]);
    await renderDataRights();
    await flush();
    expect(mockListDevices).toHaveBeenCalledWith(SERVER);
    expect(screen.getByText("Mac Web · 当前设备")).toBeTruthy();
  });

  test("破坏性操作进行中置为 busy 防止重复触发", async () => {
    useMealStore.setState({ hydrated: true, serverURL: SERVER, syncState: "synced" });
    let resolveClear!: (value: { analysesCleared: number }) => void;
    mockClearAiCache.mockReturnValue(
      new Promise((resolve) => {
        resolveClear = resolve;
      }),
    );
    await renderDataRights();
    await fireEvent.press(screen.getByLabelText("打开清除缓存确认"));
    await fireEvent.press(screen.getByLabelText("清除缓存"));

    expect(screen.getByLabelText("打开删除确认")).toBeDisabled();
    expect(screen.getByLabelText("打开清除缓存确认")).toBeDisabled();

    await act(async () => {
      resolveClear({ analysesCleared: 1 });
    });
    await flush();
    expect(screen.getByLabelText("打开删除确认")).toBeEnabled();
    expect(screen.getByText("已清除 1 条识别缓存")).toBeTruthy();
  });

  test("Web 导出延迟 1000ms 调用 URL.revokeObjectURL", async () => {
    jest.useFakeTimers();
    const originalOS = Platform.OS;
    const originalDocument = (globalThis as { document?: unknown }).document;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const click = jest.fn();
    const revokeSpy = jest.fn();
    Platform.OS = "web";
    (globalThis as { document?: unknown }).document = {
      createElement: jest.fn(() => ({ href: "", download: "", click })),
    };
    URL.createObjectURL = jest.fn(() => "blob:backup");
    URL.revokeObjectURL = revokeSpy;
    try {
      await renderDataRights();
      await act(async () => {
        await fireEvent.press(screen.getByLabelText("导出备份"));
      });
      expect(click).toHaveBeenCalledTimes(1);
      expect(revokeSpy).not.toHaveBeenCalled();

      act(() => {
        jest.advanceTimersByTime(1000);
      });
      expect(revokeSpy).toHaveBeenCalledWith("blob:backup");
    } finally {
      Platform.OS = originalOS;
      (globalThis as { document?: unknown }).document = originalDocument;
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      jest.useRealTimers();
    }
  });
});
