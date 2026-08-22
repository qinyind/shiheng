import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import { formatReminderCopy, reminderNotificationTitle, type ReminderFire } from "@diet/domain";

export type ReminderPermission = "granted" | "denied" | "undetermined" | "unsupported";

export type ReminderTap = { dateKey: string; mealID: string };

const CHANNEL_ID = "meals";
const TAP_KIND = "meal-reminder";

let handlerReady = false;
let scheduleSeq = 0;

function isWeb(): boolean {
  return Platform.OS === "web";
}

function mapStatus(status: { granted: boolean; status?: string }): ReminderPermission {
  if (status.granted) return "granted";
  if (status.status === "undetermined") return "undetermined";
  return "denied";
}

function ensureNativeSetup(): void {
  if (isWeb() || handlerReady) return;
  handlerReady = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  const copy = formatReminderCopy();
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: copy.channelName,
    importance: Notifications.AndroidImportance.HIGH,
  });
}

export function reminderIdentifier(dateKey: string, mealID: string): string {
  return `shiheng-meal:${dateKey}:${mealID}`;
}

export async function getReminderPermission(): Promise<ReminderPermission> {
  if (isWeb()) return "unsupported";
  try {
    ensureNativeSetup();
    const status = await Notifications.getPermissionsAsync();
    return mapStatus(status);
  } catch {
    return "denied";
  }
}

export async function requestReminderPermission(): Promise<ReminderPermission> {
  if (isWeb()) return "unsupported";
  try {
    ensureNativeSetup();
    await ensureAndroidChannel();
    const status = await Notifications.requestPermissionsAsync();
    return mapStatus(status);
  } catch {
    return "denied";
  }
}

export async function syncScheduledReminders(fires: ReminderFire[]): Promise<void> {
  if (isWeb()) return;
  const seq = ++scheduleSeq;
  try {
    ensureNativeSetup();
    const permission = await getReminderPermission();
    if (seq !== scheduleSeq) return;
    await Notifications.cancelAllScheduledNotificationsAsync();
    if (seq !== scheduleSeq) return;
    if (permission !== "granted") return;
    await ensureAndroidChannel();
    if (seq !== scheduleSeq) return;
    const copy = formatReminderCopy();
    const now = Date.now();
    for (const fire of fires) {
      if (seq !== scheduleSeq) return;
      if (fire.fireAtMs - now < 1000) continue;
      await Notifications.scheduleNotificationAsync({
        identifier: reminderIdentifier(fire.dateKey, fire.mealID),
        content: {
          title: reminderNotificationTitle(fire.mealName),
          body: copy.notificationBody,
          data: { kind: TAP_KIND, dateKey: fire.dateKey, mealID: fire.mealID },
          sound: true,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: fire.fireAtMs,
          channelId: CHANNEL_ID,
        },
      });
    }
  } catch {
    return;
  }
}

function tapFromData(data: unknown): ReminderTap | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.kind !== TAP_KIND) return null;
  if (typeof record.dateKey !== "string" || typeof record.mealID !== "string") return null;
  return { dateKey: record.dateKey, mealID: record.mealID };
}

function tapFromResponse(response: Notifications.NotificationResponse | null): ReminderTap | null {
  return tapFromData(response?.notification.request.content.data);
}

function consumeTap(response: Notifications.NotificationResponse | null, seen: Set<string>, handler: (tap: ReminderTap) => void): void {
  if (!response) return;
  const identifier = response.notification.request.identifier;
  if (identifier && seen.has(identifier)) return;
  const tap = tapFromResponse(response);
  if (!tap) return;
  if (identifier) seen.add(identifier);
  handler(tap);
  try {
    Notifications.clearLastNotificationResponse();
  } catch {
    // 清不掉也不重复处理：本会话 seen 已记下。
  }
}

export function subscribeReminderTaps(handler: (tap: ReminderTap) => void): () => void {
  if (isWeb()) return () => undefined;
  try {
    ensureNativeSetup();
    const seen = new Set<string>();
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      consumeTap(response, seen, handler);
    });
    consumeTap(Notifications.getLastNotificationResponse(), seen, handler);
    return () => subscription.remove();
  } catch {
    return () => undefined;
  }
}

export function parseReminderTapData(data: unknown): ReminderTap | null {
  return tapFromData(data);
}
