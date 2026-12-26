/// <reference types="jest" />
import { AccessibilityInfo, Platform } from "react-native";
import { act, renderHook } from "@testing-library/react-native";
import * as Haptics from "expo-haptics";
import { playSaveHaptic } from "../api/haptics";
import { playSaveHaptic as playSaveHapticWeb } from "../api/haptics.web";
import { useLogFeedback } from "../hooks/useLogFeedback";
import { useMealStore } from "../store/mealStore";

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

jest.mock("expo-haptics", () => ({
  notificationAsync: jest.fn(() => Promise.resolve()),
  NotificationFeedbackType: { Success: "success" },
}));

const mockedHaptics = Haptics as unknown as { notificationAsync: jest.Mock };

function setOS(os: string) {
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => os });
}

const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.setState(initialMealState, true);
}

describe("haptics adapter", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedHaptics.notificationAsync.mockResolvedValue(undefined);
  });

  test("web: native file does not call expo-haptics", async () => {
    setOS("web");
    await playSaveHaptic();
    expect(mockedHaptics.notificationAsync).not.toHaveBeenCalled();
  });

  test("web.ts is a no-op even on native Platform", async () => {
    setOS("ios");
    await playSaveHapticWeb();
    expect(mockedHaptics.notificationAsync).not.toHaveBeenCalled();
  });

  test("ios: Success notification", async () => {
    setOS("ios");
    await playSaveHaptic();
    expect(mockedHaptics.notificationAsync).toHaveBeenCalledWith("success");
  });

  test("native throw is swallowed", async () => {
    setOS("ios");
    mockedHaptics.notificationAsync.mockRejectedValue(new Error("UnavailabilityError"));
    await expect(playSaveHaptic()).resolves.toBeUndefined();
  });
});

describe("useLogFeedback", () => {
  beforeEach(() => {
    resetStore();
    jest.clearAllMocks();
    setOS("ios");
    mockedHaptics.notificationAsync.mockResolvedValue(undefined);
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  async function flushHaptic() {
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
  }

  test("lastFeedback + enabled + not reduce-motion → play", async () => {
    await renderHook(() => useLogFeedback());
    await act(async () => {
      useMealStore.setState({ lastFeedback: { kind: "logged", atMs: 1 }, hapticEnabled: true });
    });
    await flushHaptic();
    expect(mockedHaptics.notificationAsync).toHaveBeenCalledWith("success");
  });

  test("hapticEnabled false → no play", async () => {
    await renderHook(() => useLogFeedback());
    await act(async () => {
      useMealStore.setState({ lastFeedback: { kind: "logged", atMs: 1 }, hapticEnabled: false });
    });
    await flushHaptic();
    expect(mockedHaptics.notificationAsync).not.toHaveBeenCalled();
  });

  test("reduce-motion → no play", async () => {
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
    await renderHook(() => useLogFeedback());
    await act(async () => {
      useMealStore.setState({ lastFeedback: { kind: "logged", atMs: 1 }, hapticEnabled: true });
    });
    await flushHaptic();
    expect(mockedHaptics.notificationAsync).not.toHaveBeenCalled();
  });
});
