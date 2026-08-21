import { shiftDate } from "./dates.ts";
import { dayTypeOnDate } from "./dayType.ts";
import type { SavedEntry } from "./sync.ts";
import type { DayTargetSnapshot, DayType, Timing } from "./types.ts";

export type CopySourceKind = "yesterday" | "lastSameType";

export type CopySource = {
  kind: CopySourceKind;
  dateKey: string;
  entries: SavedEntry[];
};

export type FindCopySourcesInput = {
  selectedDate: string;
  mealID: string;
  entries: readonly SavedEntry[];
  dayTargets: Record<string, Pick<DayTargetSnapshot, "dayType">>;
  dayTypes: Record<string, DayType>;
  timing: Timing;
  setupCompleted?: boolean;
  trainingDaysPerWeek?: number | null;
};

function mealEntriesOn(entries: readonly SavedEntry[], dateKey: string, mealID: string): SavedEntry[] {
  return entries.filter((entry) => entry.dateKey === dateKey && entry.mealID === mealID);
}

function lastSameTypeDate(input: FindCopySourcesInput, wantedType: DayType): string | null {
  const dates = [
    ...new Set(
      input.entries
        .filter((entry) => entry.mealID === input.mealID && entry.dateKey < input.selectedDate)
        .map((entry) => entry.dateKey),
    ),
  ].sort((a, b) => b.localeCompare(a));
  for (const dateKey of dates) {
    if (dayTypeOnDate(dateKey, input) === wantedType) return dateKey;
  }
  return null;
}

// 昨天同一餐 + 上次同日型同一餐。两源同一天只返回 yesterday。不含 selectedDate / 未来。
export function findCopySources(input: FindCopySourcesInput): CopySource[] {
  const yesterdayKey = shiftDate(input.selectedDate, -1);
  const yesterdayEntries = mealEntriesOn(input.entries, yesterdayKey, input.mealID);
  const yesterday: CopySource | null =
    yesterdayEntries.length > 0 ? { kind: "yesterday", dateKey: yesterdayKey, entries: yesterdayEntries } : null;

  const wantedType = dayTypeOnDate(input.selectedDate, input);
  const lastDate = lastSameTypeDate(input, wantedType);
  // 上次同类日就是昨天 → 折叠，不把更早的同类日再开一档。
  const lastEntries =
    lastDate && lastDate !== yesterdayKey ? mealEntriesOn(input.entries, lastDate, input.mealID) : [];
  const lastSameType: CopySource | null =
    lastDate && lastDate !== yesterdayKey && lastEntries.length > 0
      ? { kind: "lastSameType", dateKey: lastDate, entries: lastEntries }
      : null;

  return [yesterday, lastSameType].filter((source): source is CopySource => source !== null);
}
