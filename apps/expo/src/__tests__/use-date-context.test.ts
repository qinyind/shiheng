/// <reference types="jest" />
import { act, renderHook } from "@testing-library/react-native";
import { AppState } from "react-native";
import { useDateContext } from "../hooks/useDateContext";
import { useMealStore } from "../store/mealStore";

// ---- 原生存储打桩（persist.ts 顶层 import）----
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

// RN jest preset 已把 AppState 替换成 mock（addEventListener 是 jest.fn）。
// 这里只覆写 addEventListener 的实现：捕获 change 回调、返回可断言的 remove。
let appStateHandler: ((state: string) => void) | undefined;
let mockAppStateRemove: jest.Mock;

// 模块级单例 store：每例前恢复初始状态（actions 一并恢复，replace=true）。
const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.setState(initialMealState, true);
}

async function triggerAppState(state: string) {
  await act(async () => {
    appStateHandler?.(state);
  });
}

describe("useDateContext", () => {
  beforeEach(() => {
    resetStore();
    mockAppStateRemove = jest.fn();
    appStateHandler = undefined;
    (AppState.addEventListener as jest.Mock).mockImplementation(
      (_type: string, handler: (state: string) => void) => {
        appStateHandler = handler;
        return { remove: mockAppStateRemove };
      },
    );
    (AppState.addEventListener as jest.Mock).mockClear();
  });

  test("挂载调一次 refreshTodayIfNeeded 并注册 change 监听", async () => {
    const refreshTodayIfNeeded = jest.fn();
    useMealStore.setState({ refreshTodayIfNeeded });

    await renderHook(() => useDateContext());

    expect(refreshTodayIfNeeded).toHaveBeenCalledTimes(1);
    expect(AppState.addEventListener).toHaveBeenCalledWith("change", expect.any(Function));
  });

  test("background 不触发、active 触发", async () => {
    const refreshTodayIfNeeded = jest.fn();
    useMealStore.setState({ refreshTodayIfNeeded });

    await renderHook(() => useDateContext());
    expect(refreshTodayIfNeeded).toHaveBeenCalledTimes(1);

    await triggerAppState("background");
    expect(refreshTodayIfNeeded).toHaveBeenCalledTimes(1);

    await triggerAppState("active");
    expect(refreshTodayIfNeeded).toHaveBeenCalledTimes(2);
  });

  test("卸载移除 AppState 监听", async () => {
    const refreshTodayIfNeeded = jest.fn();
    useMealStore.setState({ refreshTodayIfNeeded });

    const { unmount } = await renderHook(() => useDateContext());

    await unmount();
    expect(mockAppStateRemove).toHaveBeenCalled();
  });
});
