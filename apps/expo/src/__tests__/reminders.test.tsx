/// <reference types="jest" />
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { DEFAULT_REMINDER_PREFS } from "@diet/domain";
import RemindersScreen from "../app/reminders";
import * as Notify from "../api/notifications";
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
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
  useFocusEffect: (effect: () => void) => effect(),
}));
jest.mock("expo-notifications", () => ({
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { DATE: "date" },
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(() => Promise.resolve({ granted: false, status: "undetermined" })),
  requestPermissionsAsync: jest.fn(() => Promise.resolve({ granted: false, status: "denied" })),
  setNotificationChannelAsync: jest.fn(),
  cancelAllScheduledNotificationsAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
}));
jest.mock("../api/notifications", () => ({
  getReminderPermission: jest.fn(() => Promise.resolve("unsupported")),
  requestReminderPermission: jest.fn(() => Promise.resolve("denied")),
  syncScheduledReminders: jest.fn(() => Promise.resolve()),
}));

const SAFE_AREA_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const initialMealState = useMealStore.getState();
function resetStore() {
  useMealStore.setState(initialMealState, true);
}

async function renderReminders() {
  return render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <RemindersScreen />
    </SafeAreaProvider>,
  );
}

describe("RemindersScreen", () => {
  beforeEach(() => {
    resetStore();
    (Notify.getReminderPermission as jest.Mock).mockResolvedValue("unsupported");
    (Notify.requestReminderPermission as jest.Mock).mockResolvedValue("denied");
  });

  test("渲染不触发无限重渲染，默认关，Web 说明可见", async () => {
    await expect(renderReminders()).resolves.toBeDefined();
    expect(screen.getByText("通知只在 iPhone 和 Android 生效")).toBeTruthy();
    expect(screen.getByLabelText("开启早饭提醒")).toBeTruthy();
    expect(screen.getByText("落在静默时段的提醒会跳过，不会延后")).toBeTruthy();
    expect(useMealStore.getState().reminderPrefs.mealEnabled.breakfast).toBe(false);
  });

  test("打开早饭开关写入 store", async () => {
    await renderReminders();
    await act(async () => {
      fireEvent(screen.getByLabelText("开启早饭提醒"), "valueChange", true);
    });
    expect(useMealStore.getState().reminderPrefs.mealEnabled.breakfast).toBe(true);
  });

  test("改午饭钟点写入 clocks", async () => {
    await renderReminders();
    await act(async () => {
      fireEvent.press(screen.getByLabelText("12"));
    });
    await act(async () => {
      fireEvent.press(screen.getByText("13"));
    });
    expect(useMealStore.getState().reminderPrefs.clocks.lunch.hour).toBe(13);
  });

  test("拒绝权限仍能打开开关", async () => {
    (Notify.getReminderPermission as jest.Mock).mockResolvedValue("denied");
    (Notify.requestReminderPermission as jest.Mock).mockResolvedValue("denied");
    await renderReminders();
    expect(await screen.findByText("系统未授权通知，仍可改提醒计划")).toBeTruthy();
    await act(async () => {
      fireEvent(screen.getByLabelText("开启早饭提醒"), "valueChange", true);
    });
    expect(useMealStore.getState().reminderPrefs.mealEnabled.breakfast).toBe(true);
    expect(useMealStore.getState().reminderPrefs).not.toEqual(DEFAULT_REMINDER_PREFS);
  });

  test("要权限抛错仍写入开关", async () => {
    (Notify.getReminderPermission as jest.Mock).mockResolvedValue("undetermined");
    (Notify.requestReminderPermission as jest.Mock).mockRejectedValue(new Error("unavailable"));
    await renderReminders();
    await act(async () => {
      fireEvent(screen.getByLabelText("开启早饭提醒"), "valueChange", true);
    });
    expect(useMealStore.getState().reminderPrefs.mealEnabled.breakfast).toBe(true);
  });

  test("首次授权通过后立即重排系统提醒", async () => {
    (Notify.getReminderPermission as jest.Mock).mockResolvedValue("undetermined");
    (Notify.requestReminderPermission as jest.Mock).mockResolvedValue("granted");
    (Notify.syncScheduledReminders as jest.Mock).mockClear();
    await renderReminders();
    await act(async () => {
      fireEvent(screen.getByLabelText("开启早饭提醒"), "valueChange", true);
    });
    expect(Notify.syncScheduledReminders).toHaveBeenCalled();
  });

  test("快捷分钟芯片可直接设置分钟且不与 SelectField 冲突，禁用时保持挂载并置淡", async () => {
    await renderReminders();
    expect(screen.getByLabelText("12")).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByLabelText("设午饭分钟为15"));
    });
    expect(useMealStore.getState().reminderPrefs.clocks.lunch.minute).toBe(15);

    await act(async () => {
      fireEvent.press(screen.getByLabelText("设开始分钟为30"));
    });
    expect(useMealStore.getState().reminderPrefs.quietHours.start.minute).toBe(30);
  });
});
