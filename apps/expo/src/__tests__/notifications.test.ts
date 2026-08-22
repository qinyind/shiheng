/// <reference types="jest" />
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import {
  getReminderPermission,
  parseReminderTapData,
  reminderIdentifier,
  requestReminderPermission,
  subscribeReminderTaps,
  syncScheduledReminders,
} from "../api/notifications";

jest.mock("expo-notifications", () => ({
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { DATE: "date" },
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  cancelAllScheduledNotificationsAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
}));

const mocked = Notifications as unknown as {
  getPermissionsAsync: jest.Mock;
  requestPermissionsAsync: jest.Mock;
  cancelAllScheduledNotificationsAsync: jest.Mock;
  scheduleNotificationAsync: jest.Mock;
  setNotificationChannelAsync: jest.Mock;
  addNotificationResponseReceivedListener: jest.Mock;
  getLastNotificationResponse: jest.Mock;
  clearLastNotificationResponse: jest.Mock;
};

function setOS(os: string) {
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => os });
}

const fire = {
  dateKey: "2026-08-16",
  mealID: "breakfast" as const,
  mealName: "早饭",
  fireAtMs: Date.now() + 60_000,
};

describe("notifications adapter", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mocked.getPermissionsAsync.mockResolvedValue({ granted: true, status: "granted" });
    mocked.requestPermissionsAsync.mockResolvedValue({ granted: true, status: "granted" });
    mocked.cancelAllScheduledNotificationsAsync.mockResolvedValue(undefined);
    mocked.scheduleNotificationAsync.mockResolvedValue("id");
  });

  test("web: no schedule and no permission prompt", async () => {
    setOS("web");
    expect(await getReminderPermission()).toBe("unsupported");
    expect(await requestReminderPermission()).toBe("unsupported");
    await syncScheduledReminders([fire]);
    expect(mocked.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(mocked.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mocked.getPermissionsAsync).not.toHaveBeenCalled();
  });

  test("native granted: cancel-all then DATE schedule with identifier and data", async () => {
    setOS("ios");
    await syncScheduledReminders([fire]);
    expect(mocked.cancelAllScheduledNotificationsAsync).toHaveBeenCalled();
    expect(mocked.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        identifier: reminderIdentifier("2026-08-16", "breakfast"),
        content: expect.objectContaining({
          title: "早饭",
          body: "该记这餐了",
          data: { kind: "meal-reminder", dateKey: "2026-08-16", mealID: "breakfast" },
        }),
        trigger: expect.objectContaining({ type: "date", date: fire.fireAtMs }),
      }),
    );
  });

  test("native denied: no schedule, no throw", async () => {
    setOS("ios");
    mocked.getPermissionsAsync.mockResolvedValue({ granted: false, status: "denied" });
    await expect(syncScheduledReminders([fire])).resolves.toBeUndefined();
    expect(mocked.cancelAllScheduledNotificationsAsync).toHaveBeenCalled();
    expect(mocked.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  test("tap parser ignores non-meal-reminder payloads", () => {
    expect(parseReminderTapData({ kind: "other", dateKey: "2026-08-16", mealID: "breakfast" })).toBeNull();
    expect(parseReminderTapData({ kind: "meal-reminder", dateKey: "2026-08-16", mealID: "lunch" })).toEqual({
      dateKey: "2026-08-16",
      mealID: "lunch",
    });
  });

  test("last tap is handled once and then cleared", () => {
    setOS("ios");
    const response = {
      notification: {
        request: {
          identifier: reminderIdentifier("2026-08-16", "breakfast"),
          content: { data: { kind: "meal-reminder", dateKey: "2026-08-16", mealID: "breakfast" } },
        },
      },
    };
    mocked.getLastNotificationResponse.mockReturnValue(response);
    const handler = jest.fn();
    const unsubscribe = subscribeReminderTaps(handler);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ dateKey: "2026-08-16", mealID: "breakfast" });
    expect(mocked.clearLastNotificationResponse).toHaveBeenCalled();
    const listener = mocked.addNotificationResponseReceivedListener.mock.calls[0][0] as (event: unknown) => void;
    listener(response);
    expect(handler).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  test("stale schedule pass does not resurrect a cancelled fire", async () => {
    setOS("ios");
    let releaseFirst: () => void = () => undefined;
    mocked.cancelAllScheduledNotificationsAsync.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = () => resolve(undefined);
        }),
    );
    const first = syncScheduledReminders([fire]);
    for (let i = 0; i < 20 && mocked.cancelAllScheduledNotificationsAsync.mock.calls.length === 0; i++) {
      await Promise.resolve();
    }
    expect(mocked.cancelAllScheduledNotificationsAsync).toHaveBeenCalled();
    const second = syncScheduledReminders([]);
    releaseFirst();
    await Promise.all([first, second]);
    expect(mocked.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  test("native permission throw is denied, schedule does not reject", async () => {
    setOS("ios");
    mocked.getPermissionsAsync.mockRejectedValue(new Error("unavailable"));
    await expect(getReminderPermission()).resolves.toBe("denied");
    await expect(syncScheduledReminders([fire])).resolves.toBeUndefined();
    expect(mocked.scheduleNotificationAsync).not.toHaveBeenCalled();
  });
});
