import { originalsEqual, resolveEntryOriginal, type EntryOriginal } from "./entryOriginal.ts";
import { resolveEntrySource, type EntrySource } from "./entrySource.ts";
import { resolveDeletedTemplateIDs, resolveMealTemplates, type SavedMealTemplate } from "./mealTemplates.ts";
import { resolveHapticEnabled } from "./logFeedback.ts";
import { resolveThemeId, type ThemeId } from "./theme.ts";
import { resolvePlanVersions, type PlanVersion } from "./planVersion.ts";
import { reminderPrefsEqual, resolveReminderPrefs, type ReminderPrefs } from "./reminders.ts";
import { resolveSetupCompleted } from "./setup.ts";
import type { DayTargetSnapshot, DayType, Macro, Profile } from "./types.ts";
import { resolveDeletedWeightDates, resolveWeightLogs, type WeightLog } from "./weightLog.ts";

// 与 SwiftUI FoodEntry 对应的 canonical 条目（dateKey + mealID + per100）。
// F3-05：source 可选；缺字段/非法值读成 manual，hydrate 不回写。
// original 可选：AI 服务端刚返回的名/克/per100 快照；缺/非法当缺，不丢条目，hydrate 不回填。
export type SavedEntry = {
  id: string;
  dateKey: string;
  mealID: string;
  foodName: string;
  grams: number;
  per100: Macro;
  source?: EntrySource;
  original?: EntryOriginal;
};

// 与 SwiftUI Food 对应的自定义食材（per100 内聚）。
export type SavedCustomFood = {
  id: string;
  name: string;
  category: string;
  per100: Macro;
};

// canonical 存储/同步状态（与 SwiftUI SavedState 对齐；tombstone 用删除 ID 集合）。
// dayTargets（F0-05）为每日目标快照：旧 payload 可能缺失该字段，所有读取点须 `?? {}` 兜底。
export type SavedState = {
  profile: Profile;
  entries: SavedEntry[];
  customFoods: SavedCustomFood[];
  dayTypes: Record<string, DayType>;
  dayTargets: Record<string, DayTargetSnapshot>;
  deletedEntryIDs: string[];
  deletedFoodIDs: string[];
  // F1-01：首次设置完成态与每周训练频率。不进 Profile（资料页按 8 字段重建会抹掉）。
  setupCompleted: boolean;
  trainingDaysPerWeek: number | null;
  // F1-03：收藏与常用克数。key = foodNameKey。false = 明确取消，禁止 delete（merge 会把远端 true 复活）。
  favorites: Record<string, boolean>;
  defaultPortions: Record<string, number>;
  // F1-04：整餐模板。items 是快照，不含 foodId / 源 entry id。缺字段 = []，不 grandfather。
  templates: SavedMealTemplate[];
  deletedTemplateIDs: string[];
  // F2-04：餐次提醒。不进 Profile（资料页按 8 字段重建会抹掉）。缺字段 = 全关默认，不 grandfather 成开启。
  reminderPrefs: ReminderPrefs;
  // F2-05：记餐触觉。不进 Profile。缺字段 = 开（grandfather on）。
  hapticEnabled: boolean;
  // 外观主题。不进 Profile。缺字段 = 现用暖绿。同步时本地赢。
  themeId: ThemeId;
  // F3-01：体重时间序列。不进 Profile。缺字段 = []，不 grandfather 假称重点。
  weightLogs: WeightLog[];
  deletedWeightDates: string[];
  // F3-04：方案调整版本。不进 Profile。缺字段 = []，不 grandfather 一条当前方案。
  planVersions: PlanVersion[];
};

// 服务端同步信封（/v1/sync 的 GET/PUT 返回；version 乐观锁）。
export type RemoteStateEnvelope = {
  version: number;
  state: SavedState | null;
  updatedAt: string | null;
};

// 与 SwiftUI MealStore.merge(local:remote:) 一致：
// profile 本地赢；entries/customFoods 按 id 合并、重复取 local、滤 tombstone；
// dayTypes 同 key 取 local；tombstone 取并集。
export function merge(local: SavedState, remote: SavedState): SavedState {
  const entryTombstones = new Set([...(local.deletedEntryIDs ?? []), ...(remote.deletedEntryIDs ?? [])]);
  const foodTombstones = new Set([...(local.deletedFoodIDs ?? []), ...(remote.deletedFoodIDs ?? [])]);
  const entriesById = new Map<string, SavedEntry>();
  for (const entry of [...(remote.entries ?? []), ...(local.entries ?? [])]) entriesById.set(entry.id, entry);
  const entries = [...entriesById.values()]
    .filter((entry) => !entryTombstones.has(entry.id))
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  const foodsById = new Map<string, SavedCustomFood>();
  for (const food of [...(remote.customFoods ?? []), ...(local.customFoods ?? [])]) foodsById.set(food.id, food);
  const foods = [...foodsById.values()].filter((food) => !foodTombstones.has(food.id));
  const templateTombstones = new Set([
    ...resolveDeletedTemplateIDs(local.deletedTemplateIDs),
    ...resolveDeletedTemplateIDs(remote.deletedTemplateIDs),
  ]);
  const templatesById = new Map<string, SavedMealTemplate>();
  for (const template of [...resolveMealTemplates(remote.templates), ...resolveMealTemplates(local.templates)]) {
    templatesById.set(template.id, template);
  }
  const templates = [...templatesById.values()].filter((template) => !templateTombstones.has(template.id));
  const validEntryDates = new Set(entries.map((entry) => entry.dateKey));
  const mergedDayTargets = { ...(remote.dayTargets ?? {}), ...(local.dayTargets ?? {}) };
  const dayTargets = Object.fromEntries(
    Object.entries(mergedDayTargets).filter(([dateKey]) => validEntryDates.has(dateKey)),
  );
  return {
    profile: local.profile,
    entries,
    customFoods: foods,
    dayTypes: { ...(remote.dayTypes ?? {}), ...(local.dayTypes ?? {}) },
    // 同 dayTypes：同 key 本地赢（本地是最新编辑），并剪除已无任何 entry 的孤儿快照。
    dayTargets,
    deletedEntryIDs: [...entryTombstones],
    deletedFoodIDs: [...foodTombstones],
    // 任一端完成 ⇒ 完成：一侧跳过不能把另一侧已完成的设置打回示例。
    setupCompleted: resolveSetupCompleted(local) || resolveSetupCompleted(remote),
    trainingDaysPerWeek: local.trainingDaysPerWeek,
    // 同 dayTargets：同 key 本地赢；`?? {}` 容忍旧 payload 缺字段。
    favorites: { ...(remote.favorites ?? {}), ...(local.favorites ?? {}) },
    defaultPortions: { ...(remote.defaultPortions ?? {}), ...(local.defaultPortions ?? {}) },
    templates,
    deletedTemplateIDs: [...templateTombstones],
    reminderPrefs: resolveReminderPrefs(local.reminderPrefs),
    hapticEnabled: resolveHapticEnabled(local.hapticEnabled),
    themeId: resolveThemeId(local.themeId),
    ...mergeWeightLogs(local, remote),
    planVersions: mergePlanVersions(local, remote),
  };
}

function mergePlanVersions(local: SavedState, remote: SavedState): PlanVersion[] {
  const byId = new Map<string, PlanVersion>();
  for (const item of resolvePlanVersions(remote.planVersions)) byId.set(item.id, item);
  for (const item of resolvePlanVersions(local.planVersions)) byId.set(item.id, item);
  return [...byId.values()];
}

function mergeWeightLogs(local: SavedState, remote: SavedState): { weightLogs: WeightLog[]; deletedWeightDates: string[] } {
  const localLogs = resolveWeightLogs(local.weightLogs);
  const remoteLogs = resolveWeightLogs(remote.weightLogs);
  const tombstones = new Set([
    ...resolveDeletedWeightDates(local.deletedWeightDates),
    ...resolveDeletedWeightDates(remote.deletedWeightDates),
  ]);
  for (const item of localLogs) tombstones.delete(item.dateKey);
  const byDate = new Map<string, WeightLog>();
  for (const item of remoteLogs) {
    if (!tombstones.has(item.dateKey)) byDate.set(item.dateKey, item);
  }
  for (const item of localLogs) byDate.set(item.dateKey, item);
  const weightLogs = [...byDate.values()]
    .filter((item) => !tombstones.has(item.dateKey))
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  return { weightLogs, deletedWeightDates: [...tombstones] };
}

// ---- isSameState：语义相等，用于同步 dirty 判定与本地写盘 diff ----
// merge 会按 dateKey 排序 entries、用 Set 重排 tombstone，因此不能按数组下标比较，
// 必须按 id / 键 / 集合做顺序无关的比较，否则内容相同的状态会被误判为不同。

function macrosEqual(a: Macro, b: Macro): boolean {
  return a.carbs === b.carbs && a.protein === b.protein && a.fat === b.fat && a.kcal === b.kcal;
}

function profilesEqual(a: Profile, b: Profile): boolean {
  return (
    a.sex === b.sex &&
    a.age === b.age &&
    a.height === b.height &&
    a.weight === b.weight &&
    a.goal === b.goal &&
    a.timing === b.timing &&
    a.level === b.level &&
    a.cardioDaily === b.cardioDaily
  );
}

function entriesEqual(a: SavedEntry, b: SavedEntry): boolean {
  return (
    a.id === b.id &&
    a.dateKey === b.dateKey &&
    a.mealID === b.mealID &&
    a.foodName === b.foodName &&
    a.grams === b.grams &&
    macrosEqual(a.per100, b.per100) &&
    resolveEntrySource(a.source) === resolveEntrySource(b.source) &&
    originalsEqual(resolveEntryOriginal(a.original), resolveEntryOriginal(b.original))
  );
}

function foodsEqual(a: SavedCustomFood, b: SavedCustomFood): boolean {
  return a.id === b.id && a.name === b.name && a.category === b.category && macrosEqual(a.per100, b.per100);
}

function templateItemsEqual(a: SavedMealTemplate["items"], b: SavedMealTemplate["items"]): boolean {
  if (a.length !== b.length) return false;
  return a.every((item, index) => {
    const other = b[index];
    return item.foodName === other.foodName && item.grams === other.grams && macrosEqual(item.per100, other.per100);
  });
}

function templatesEqual(a: SavedMealTemplate, b: SavedMealTemplate): boolean {
  return a.id === b.id && a.name === b.name && a.dayType === b.dayType && templateItemsEqual(a.items, b.items);
}

function byIdEqual<T extends { id: string }>(a: T[], b: T[], eq: (x: T, y: T) => boolean): boolean {
  const aById = new Map(a.map((item) => [item.id, item]));
  const bById = new Map(b.map((item) => [item.id, item]));
  if (aById.size !== bById.size) return false;
  for (const [id, item] of aById) {
    const match = bById.get(id);
    if (!match || !eq(item, match)) return false;
  }
  return true;
}

function sameStringSet(a: string[], b: string[]): boolean {
  const aSet = new Set(a);
  const bSet = new Set(b);
  if (aSet.size !== bSet.size) return false;
  for (const item of aSet) {
    if (!bSet.has(item)) return false;
  }
  return true;
}

// dayTargets 语义相等：key 数相等 + 逐 key 比 dayType/target/planLabel/weight/timing。
// `?? {}` 容忍旧 payload（F0-05 前无该字段）。缺 timing 与缺 timing 相等，一边有一边无则不等。
function dayTargetsEqual(a: Record<string, DayTargetSnapshot>, b: Record<string, DayTargetSnapshot>): boolean {
  const aKeys = Object.keys(a ?? {});
  const bKeys = Object.keys(b ?? {});
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => {
    const av = a[key];
    const bv = b[key];
    return (
      !!av &&
      !!bv &&
      av.dayType === bv.dayType &&
      macrosEqual(av.target, bv.target) &&
      av.planLabel === bv.planLabel &&
      av.weight === bv.weight &&
      av.timing === bv.timing &&
      av.goal === bv.goal
    );
  });
}

function recordsEqual<T>(
  a: Record<string, T> | undefined,
  b: Record<string, T> | undefined,
  eq: (x: T, y: T) => boolean,
): boolean {
  const aMap = a ?? {};
  const bMap = b ?? {};
  const aKeys = Object.keys(aMap);
  const bKeys = Object.keys(bMap);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => Object.prototype.hasOwnProperty.call(bMap, key) && eq(aMap[key], bMap[key]));
}

export function isSameState(a: SavedState, b: SavedState): boolean {
  return (
    profilesEqual(a.profile, b.profile) &&
    byIdEqual(a.entries ?? [], b.entries ?? [], entriesEqual) &&
    byIdEqual(a.customFoods ?? [], b.customFoods ?? [], foodsEqual) &&
    recordsEqual(a.dayTypes, b.dayTypes, (x, y) => x === y) &&
    dayTargetsEqual(a.dayTargets, b.dayTargets) &&
    sameStringSet(a.deletedEntryIDs ?? [], b.deletedEntryIDs ?? []) &&
    sameStringSet(a.deletedFoodIDs ?? [], b.deletedFoodIDs ?? []) &&
    a.setupCompleted === b.setupCompleted &&
    a.trainingDaysPerWeek === b.trainingDaysPerWeek &&
    recordsEqual(a.favorites, b.favorites, (x, y) => x === y) &&
    recordsEqual(a.defaultPortions, b.defaultPortions, (x, y) => x === y) &&
    byIdEqual(resolveMealTemplates(a.templates), resolveMealTemplates(b.templates), templatesEqual) &&
    sameStringSet(resolveDeletedTemplateIDs(a.deletedTemplateIDs), resolveDeletedTemplateIDs(b.deletedTemplateIDs)) &&
    reminderPrefsEqual(resolveReminderPrefs(a.reminderPrefs), resolveReminderPrefs(b.reminderPrefs)) &&
    resolveHapticEnabled(a.hapticEnabled) === resolveHapticEnabled(b.hapticEnabled) &&
    resolveThemeId(a.themeId) === resolveThemeId(b.themeId) &&
    weightLogsEqual(a.weightLogs, b.weightLogs) &&
    sameStringSet(resolveDeletedWeightDates(a.deletedWeightDates), resolveDeletedWeightDates(b.deletedWeightDates)) &&
    byIdEqual(resolvePlanVersions(a.planVersions), resolvePlanVersions(b.planVersions), planVersionsEqual)
  );
}

function planVersionsEqual(a: PlanVersion, b: PlanVersion): boolean {
  return (
    a.id === b.id &&
    a.effectiveDate === b.effectiveDate &&
    a.goal === b.goal &&
    a.timing === b.timing &&
    a.planLabel === b.planLabel &&
    a.reason === b.reason
  );
}

function weightLogsEqual(a: WeightLog[] | undefined, b: WeightLog[] | undefined): boolean {
  const left = resolveWeightLogs(a);
  const right = resolveWeightLogs(b);
  if (left.length !== right.length) return false;
  const rightByDate = new Map(right.map((item) => [item.dateKey, item]));
  return left.every((item) => {
    const other = rightByDate.get(item.dateKey);
    return !!other && other.kg === item.kg && other.source === item.source;
  });
}
