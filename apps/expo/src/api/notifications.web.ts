import type { ReminderFire } from "@diet/domain";

export type ReminderPermission = "granted" | "denied" | "undetermined" | "unsupported";

export type ReminderTap = { dateKey: string; mealID: string };

export function reminderIdentifier(dateKey: string, mealID: string): string {
  return `shiheng-meal:${dateKey}:${mealID}`;
}

export async function getReminderPermission(): Promise<ReminderPermission> {
  return "unsupported";
}

export async function requestReminderPermission(): Promise<ReminderPermission> {
  return "unsupported";
}

export async function syncScheduledReminders(_fires: ReminderFire[]): Promise<void> {
  return;
}

export function subscribeReminderTaps(_handler: (tap: ReminderTap) => void): () => void {
  return () => undefined;
}

export function parseReminderTapData(data: unknown): ReminderTap | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.kind !== "meal-reminder") return null;
  if (typeof record.dateKey !== "string" || typeof record.mealID !== "string") return null;
  return { dateKey: record.dateKey, mealID: record.mealID };
}
