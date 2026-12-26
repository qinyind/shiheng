import { create } from "zustand";
import {
  DEFAULT_PROFILE,
  DEFAULT_REMINDER_PREFS,
  fillKcal,
  FOODS,
  mealsForPlan,
  calculate,
  daySituationOnDate,
  dayTypeOnDate,
  effectiveMealIdFor,
  entryOriginalFromIngredient,
  findCopySources,
  foodNameKey,
  freezeDayTarget,
  DEFAULT_HAPTIC_ENABLED,
  DEFAULT_THEME_ID,
  FEEDBACK_DISMISS_MS,
  isFavorite,
  isSameState,
  logFeedbackKind,
  keyForDate,
  recentFoodsForMeal,
  maybeMigrateEntries,
  merge,
  nextReminderFires,
  normalizeImport,
  normalizeStoredState,
  normalizeTrainingDaysPerWeek,
  per100FromPortion,
  appendPlanVersion,
  makePlanVersion,
  planChanged,
  planLabelFor,
  resolveReminderPrefs,
  resolveSetupCompleted,
  resolveTrainingDaysPerWeek,
  shiftDate,
  sortTemplatesForDayType,
  summarizeDay,
  summarizeWeek,
  targetsFor,
  todayString,
  type AiEstimate,
  type CopySource,
  type DaySituation,
  type DayTargetSnapshot,
  type DayType,
  type Goal,
  type Macro,
  type MealPreset,
  type Profile,
  type RecentFood,
  type ReminderFire,
  type ReminderPrefs,
  type SavedCustomFood,
  type SavedEntry,
  type SavedMealTemplate,
  type DaySummary,
  type EntrySource,
  type LogFeedbackKind,
  type WeekSummary,
  resolveHapticEnabled,
  resolveThemeId,
  resolveDeletedTemplateIDs,
  resolveDeletedWeightDates,
  resolveMealTemplates,
  resolvePlanVersions,
  resolveWeightLogs,
  profileWeightAfterDelete,
  profileWeightAfterWeighIn,
  removeWeightLog as dropWeightLog,
  upsertWeightLog as replaceWeightLog,
  isWeightDateKey,
  type SavedState,
  type ThemeId,
  type Timing,
  type WeightLog,
  type WeightLogSource,
  type PlanVersion,
} from "@diet/domain";
import * as ServerAPI from "../api/serverClient";
import type { ServerErrorCode } from "../api/serverClient";
import { SERVER_URL_KEY, STATE_KEY, WEB_STATE_KEY, jsonStore, tokenStore } from "../api/persist";

export type PersistState = "saving" | "saved" | "error";
export type SyncState = "local" | "dirty" | "syncing" | "synced" | "error";

// F0-06 单条删除撤销记录：被删条目 + 删除瞬间该天快照（供快照恢复，可能 undefined=未冻结天）。
export type UndoRecord = {
  entry: SavedEntry;
  dayTarget?: DayTargetSnapshot;
};

export type LogFeedback = {
  kind: LogFeedbackKind;
  atMs: number;
};

// 本地 id 生成：与 Web 版 Date.now()+随机数 一致，够用即可。
export function uuid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function macroForSaved(entry: SavedEntry): Macro {
  const scale = entry.grams / 100;
  return {
    carbs: entry.per100.carbs * scale,
    protein: entry.per100.protein * scale,
    fat: entry.per100.fat * scale,
    kcal: entry.per100.kcal * scale,
  };
}

export function sumSaved(entries: SavedEntry[]): Macro {
  return entries.reduce(
    (sum, entry) => {
      const macro = macroForSaved(entry);
      return { carbs: sum.carbs + macro.carbs, protein: sum.protein + macro.protein, fat: sum.fat + macro.fat, kcal: sum.kcal + macro.kcal };
    },
    { carbs: 0, protein: 0, fat: 0, kcal: 0 },
  );
}

export function per100For(grams: number, macros: Macro): Macro {
  return per100FromPortion(grams, macros);
}

// ---- F0-05 每日目标冻结 ----

function situationInput(state: MealStoreState) {
  return {
    dayTargets: state.dayTargets,
    dayTypes: state.dayTypes,
    timing: state.profile.timing,
    setupCompleted: state.setupCompleted,
    trainingDaysPerWeek: state.trainingDaysPerWeek,
  };
}

function situationForDate(state: MealStoreState, dateKey: string): DaySituation {
  return daySituationOnDate(dateKey, situationInput(state));
}

function dayTypeForDate(state: MealStoreState, dateKey: string): DayType {
  return dayTypeOnDate(dateKey, situationInput(state));
}

// 首次记录餐食即冻结当日目标：已冻结→原样；有记录但无快照（F0-05 前旧数据）→原样不冻（「首次记录」字面义）；
// 否则用当前 profile + 该天有效 dayType 生成快照。
function freezeForDate(state: MealStoreState, dateKey: string): Record<string, DayTargetSnapshot> {
  if (state.dayTargets[dateKey]) return state.dayTargets;
  if (state.entries.some((entry) => entry.dateKey === dateKey)) return state.dayTargets;
  // F2-01：未确认不得冻成训练日。确认后 setDayType 在已记录路径会补冻。
  if (situationForDate(state, dateKey) === "pending") return state.dayTargets;
  return { ...state.dayTargets, [dateKey]: freezeDayTarget(state.profile, dayTypeForDate(state, dateKey)) };
}

function withPlanVersion(state: MealStoreState, nextProfile: Profile): Partial<MealStoreState> {
  if (!planChanged(state.profile, nextProfile)) return { profile: nextProfile };
  return {
    profile: nextProfile,
    planVersions: appendPlanVersion(state.planVersions, makePlanVersion(uuid(), nextProfile, todayString())),
  };
}

// 注意：snapshotState 必须纳入 dayTargets——commit 的 no-op 判定用 isSameState(snapshotState(...))，
// 冻结/重冻结若没带进快照会误判为无变化，saving 卡死。
function snapshotState(state: {
  profile: Profile;
  entries: SavedEntry[];
  customFoods: SavedCustomFood[];
  dayTypes: Record<string, DayType>;
  dayTargets: Record<string, DayTargetSnapshot>;
  deletedEntryIDs: string[];
  deletedFoodIDs: string[];
  setupCompleted: boolean;
  trainingDaysPerWeek: number | null;
  favorites: Record<string, boolean>;
  defaultPortions: Record<string, number>;
  templates: SavedMealTemplate[];
  deletedTemplateIDs: string[];
  reminderPrefs: ReminderPrefs;
  hapticEnabled: boolean;
  themeId: ThemeId;
  weightLogs: WeightLog[];
  deletedWeightDates: string[];
  planVersions: PlanVersion[];
}): SavedState {
  return {
    profile: state.profile,
    entries: state.entries,
    customFoods: state.customFoods,
    dayTypes: state.dayTypes,
    dayTargets: state.dayTargets,
    deletedEntryIDs: state.deletedEntryIDs,
    deletedFoodIDs: state.deletedFoodIDs,
    setupCompleted: state.setupCompleted,
    trainingDaysPerWeek: state.trainingDaysPerWeek,
    favorites: state.favorites,
    defaultPortions: state.defaultPortions,
    templates: state.templates,
    deletedTemplateIDs: state.deletedTemplateIDs,
    reminderPrefs: state.reminderPrefs,
    hapticEnabled: state.hapticEnabled,
    themeId: state.themeId,
    weightLogs: state.weightLogs,
    deletedWeightDates: state.deletedWeightDates,
    planVersions: state.planVersions,
  };
}

type PersistedState = {
  profile: Profile;
  entries: SavedEntry[];
  customFoods: SavedCustomFood[];
  dayTypes: Record<string, DayType>;
  dayTargets: Record<string, DayTargetSnapshot>;
  deletedEntryIDs: string[];
  deletedFoodIDs: string[];
  setupCompleted: boolean;
  trainingDaysPerWeek: number | null;
  favorites: Record<string, boolean>;
  defaultPortions: Record<string, number>;
  templates: SavedMealTemplate[];
  deletedTemplateIDs: string[];
  reminderPrefs: ReminderPrefs;
  hapticEnabled: boolean;
  themeId: ThemeId;
  weightLogs: WeightLog[];
  deletedWeightDates: string[];
  planVersions: PlanVersion[];
};

export type MealStoreState = PersistedState & {
  serverURL: string;
  selectedDate: string;
  // F0-06：上次观测时的「真实今天」，跨午夜校正判定基准（非持久化，不进 snapshotState）。
  baselineToday: string;
  // F0-06：最近一次单条删除，供 8s 内撤销（非持久化，不进 snapshotState）。
  lastRemoved: UndoRecord | null;
  lastFeedback: LogFeedback | null;
  dismissedDayTypeAskDate: string | null;
  dismissedWeighAskDate: string | null;
  syncState: SyncState;
  syncMessage: string | null;
  persistState: PersistState;
  persistMessage: string | null;
  hydrated: boolean;

  hydrate: () => Promise<void>;
  retryPersist: () => Promise<void>;
  refreshTodayIfNeeded: () => void;
  undoRemoval: () => void;
  clearUndo: () => void;
  setDate: (date: string) => void;
  setDayType: (type: DayType) => void;
  setTrainingDaysPerWeek: (days: number | null) => void;
  setReminderPrefs: (prefs: ReminderPrefs) => void;
  setHapticEnabled: (enabled: boolean) => void;
  setThemeId: (themeId: ThemeId) => void;
  clearLogFeedback: () => void;
  dismissDayTypeAsk: () => void;
  dismissWeighAsk: () => void;
  upsertWeightLog: (input: { dateKey: string; kg: number; source?: WeightLogSource }) => void;
  removeWeightLog: (dateKey: string) => void;
  updateProfile: (key: keyof Profile, value: Profile[keyof Profile]) => void;
  changePlan: (goal: Goal, timing: Timing) => void;
  setProfile: (profile: Profile) => void;
  completeSetup: (input: { profile: Profile; trainingDaysPerWeek: number | null }) => void;
  skipSetup: () => void;
  addFood: (food: { id: string; name: string; category: string; per100: Macro }, grams: number, mealID: string) => void;
  toggleFavorite: (name: string) => void;
  copyMealEntries: (
    mealID: string,
    drafts: ReadonlyArray<{ foodName: string; grams: number; per100: Macro }>,
    source: EntrySource,
  ) => void;
  updateEntry: (id: string, patch: { foodName?: string; grams?: number; mealID?: string; per100?: Macro }) => void;
  saveMealTemplate: (mealID: string, name: string, dayType: DayType) => void;
  updateMealTemplate: (id: string, name: string, dayType: DayType) => void;
  removeMealTemplate: (id: string) => void;
  removeEntry: (id: string) => void;
  clearDay: () => void;
  addCustomFood: (name: string, category: string, per100: Macro) => void;
  updateCustomFood: (id: string, name: string, per100: Macro) => void;
  removeCustomFood: (id: string) => void;
  addEstimate: (estimate: AiEstimate, mealID: string, saveFlags: boolean[], original?: AiEstimate | null) => void;
  pair: (serverURL: string, pairingCode: string) => Promise<ServerErrorCode | null>;
  disconnectServer: () => Promise<void>;
  syncNow: () => Promise<void>;
  // F0-08 数据权利
  exportJSON: () => string;
  importState: (text: string) => { ok: boolean; error?: string };
  wipeAllData: () => Promise<void>;
};

// ---- 保存/同步状态机：模块级单例与纯函数 ----
let lastServerURL: string | null = null;
let persistSeq = 0;
let serverURLSeq = 0;
let persistChain: Promise<void> = Promise.resolve();
let syncInFlight: Promise<void> | null = null;
let syncEpoch = 0;
let syncAbortController: AbortController | null = null;
// F0-08 wipeAllData：清空本机数据时抑制 subscribe 的自动写盘/写 SERVER_URL_KEY，
// 否则 set 回默认态的瞬间会把刚 remove 的 STATE_KEY/SERVER_URL_KEY 又写回去。
let suppressPersist = false;

// F0-06 撤销窗口：单条删除后 8s 内可撤销，超时自动清空。模块级单例 timer（复用 persistChain 先例）。
const UNDO_WINDOW_MS = 8000;
const MAX_SYNC_CONFLICT_RETRIES = 3;
let undoTimeout: ReturnType<typeof setTimeout> | null = null;
let feedbackTimeout: ReturnType<typeof setTimeout> | null = null;

function invalidateSync(): void {
  syncEpoch += 1;
  syncAbortController?.abort();
  syncAbortController = null;
  syncInFlight = null;
}

export function resetMealStoreForTests(): void {
  if (undoTimeout) {
    clearTimeout(undoTimeout);
    undoTimeout = null;
  }
  if (feedbackTimeout) {
    clearTimeout(feedbackTimeout);
    feedbackTimeout = null;
  }
  invalidateSync();
  persistSeq += 1;
  serverURLSeq += 1;
  persistChain = Promise.resolve();
  lastServerURL = null;
  suppressPersist = false;
}

(globalThis as { __resetMealStoreTimers?: () => void }).__resetMealStoreTimers = resetMealStoreForTests;

// 本地编辑后的同步状态：未配对 → local；syncing/error 保留原信号（交给 syncNow 收尾或重试）；其余 → dirty。
function nextSyncOnLocalEdit(prev: SyncState, serverURL: string): SyncState {
  if (!serverURL) return "local";
  if (prev === "syncing" || prev === "error") return prev;
  return "dirty";
}

function persistErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "保存失败，请检查设备存储空间。";
}

// F1-03：记餐时记下正数克数。空名 / 0g 跳过；同值不拷贝。
function withDefaultPortions(
  current: Record<string, number>,
  writes: ReadonlyArray<{ name: string; grams: number }>,
): Record<string, number> {
  let next = current;
  let copied = false;
  for (const write of writes) {
    if (write.grams <= 0) continue;
    const key = foodNameKey(write.name);
    if (!key || next[key] === write.grams) continue;
    if (!copied) {
      next = { ...current };
      copied = true;
    }
    next[key] = write.grams;
  }
  return next;
}

export const useMealStore = create<MealStoreState>((set, get, api) => {
  function applyState(state: SavedState) {
    const tombstonedEntries = new Set(state.deletedEntryIDs ?? []);
    const tombstonedFoods = new Set(state.deletedFoodIDs ?? []);
    const deletedTemplateIDs = resolveDeletedTemplateIDs(state.deletedTemplateIDs);
    const tombstonedTemplates = new Set(deletedTemplateIDs);
    const deletedWeightDates = resolveDeletedWeightDates(state.deletedWeightDates);
    const tombstonedWeights = new Set(deletedWeightDates);
    const entries = maybeMigrateEntries(
      (state.entries ?? []).filter((entry) => !tombstonedEntries.has(entry.id)),
      state.profile.timing,
    );
    const customFoods = (state.customFoods ?? []).filter((food) => !tombstonedFoods.has(food.id));
    const templates = resolveMealTemplates(state.templates).filter((template) => !tombstonedTemplates.has(template.id));
    const weightLogs = resolveWeightLogs(state.weightLogs).filter((item) => !tombstonedWeights.has(item.dateKey));
    // 剪除孤儿快照：某天已无任何 entry（跨设备清空）时其快照不再有意义 → 自愈移除。
    // 本地一致态下是无操作（快照总是与 entry 同时创建/清除）。
    const validDates = new Set(entries.map((entry) => entry.dateKey));
    const dayTargets = Object.fromEntries(
      Object.entries(state.dayTargets ?? {}).filter(([dateKey]) => validDates.has(dateKey)),
    );
    set({
      profile: state.profile,
      entries,
      customFoods,
      dayTypes: state.dayTypes ?? {},
      dayTargets,
      deletedEntryIDs: [...tombstonedEntries],
      deletedFoodIDs: [...tombstonedFoods],
      setupCompleted: resolveSetupCompleted(state),
      trainingDaysPerWeek: resolveTrainingDaysPerWeek(state),
      // 偏好比某天记录活得久，不要像 orphan dayTargets 那样按 entries 裁剪。
      favorites: state.favorites ?? {},
      defaultPortions: state.defaultPortions ?? {},
      templates,
      deletedTemplateIDs,
      reminderPrefs: resolveReminderPrefs(state.reminderPrefs),
      hapticEnabled: resolveHapticEnabled(state.hapticEnabled),
      themeId: resolveThemeId(state.themeId),
      weightLogs,
      deletedWeightDates,
      planVersions: resolvePlanVersions(state.planVersions),
    });
  }

  // 所有本地 CRUD 走这里：一次 set 完成 数据变更 + 标 dirty + 标 saving。
  // 同值 no-op（如重复点已选中的 segment）数据无语义变化 → 只返回数据更新，
  // 不标 saving/dirty；否则 subscribe 的 isSameState 早退不排队写盘，saving 会永久卡住。
  const commit = (updater: (state: MealStoreState) => Partial<MealStoreState>) =>
    set((state) => {
      const update = updater(state);
      const dataChanged = !isSameState(snapshotState(state), snapshotState({ ...state, ...update }));
      if (!dataChanged) return update;
      return {
        ...update,
        syncState: nextSyncOnLocalEdit(state.syncState, state.serverURL),
        persistState: "saving",
        persistMessage: null,
      };
    });

  function startFeedbackTimer() {
    if (feedbackTimeout) {
      clearTimeout(feedbackTimeout);
      feedbackTimeout = null;
    }
    feedbackTimeout = setTimeout(() => get().clearLogFeedback(), FEEDBACK_DISMISS_MS);
    (feedbackTimeout as { unref?: () => void })?.unref?.();
  }

  function withLogFeedback(state: MealStoreState, update: Partial<MealStoreState>): Partial<MealStoreState> {
    const next = { ...state, ...update };
    return {
      ...update,
      lastFeedback: {
        kind: logFeedbackKind({ before: daySummaryFor(state), after: daySummaryFor(next) }),
        atMs: Date.now(),
      },
    };
  }

  // 有正克数写入才发完成感：commit 后 lastFeedback 引用变了才开 2.5s 定时器。
  const commitLog = (updater: (state: MealStoreState) => Partial<MealStoreState>) => {
    const prev = get().lastFeedback;
    commit(updater);
    if (get().lastFeedback !== prev) startFeedbackTimer();
  };

  // 串行写盘链 + 递增 seq：只认最新一次；成功/失败由 seq 守卫决定是否 set 状态。
  // 写盘成功/失败后的 set 只改 persistState，subscribe 的 isSameState 早退保证不递归。
  const enqueueServerURLPersist = (url: string): Promise<void> => {
    const seq = ++serverURLSeq;
    persistChain = persistChain
      .catch(() => undefined)
      .then(async () => {
        if (seq !== serverURLSeq || suppressPersist) return;
        try {
          await jsonStore.write(SERVER_URL_KEY, url);
        } catch {
          // 写 SERVER_URL_KEY 失败不覆盖 STATE_KEY 状态
        }
      });
    return persistChain;
  };

  const enqueuePersist = (snapshot: SavedState): Promise<void> => {
    const seq = ++persistSeq;
    persistChain = persistChain
      .catch(() => undefined)
      .then(async () => {
        if (seq !== persistSeq || suppressPersist) return; // 已被更新写覆盖或正在清空，跳过
        try {
          await jsonStore.write(STATE_KEY, JSON.stringify(snapshot));
          if (seq === persistSeq && !suppressPersist) set({ persistState: "saved", persistMessage: null });
        } catch (error) {
          if (seq === persistSeq && !suppressPersist) {
            set({ persistState: "error", persistMessage: persistErrorMessage(error), lastFeedback: null });
          }
        }
      });
    return persistChain;
  };

  // 每次状态变更自动持久化（等价 Swift didSet { save() }）。hydration 完成前不写，避免覆盖磁盘状态。
  // 处理器内绝不调用 set（否则触发 subscribe 无限递归）；只按数据是否变化排队写盘。
  api.subscribe((state, prevState) => {
    if (!state.hydrated) return;
    if (suppressPersist) return; // F0-08 wipeAllData 过渡期：不重写已 remove 的 keys
    if (lastServerURL !== state.serverURL) {
      lastServerURL = state.serverURL;
      void enqueueServerURLPersist(state.serverURL);
    }
    const next = snapshotState(state);
    if (isSameState(snapshotState(prevState), next)) return; // 仅状态字段变化 → 不写盘
    enqueuePersist(next);
  });

  return {
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    dayTargets: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
    setupCompleted: false,
    trainingDaysPerWeek: null,
    favorites: {},
    defaultPortions: {},
    templates: [],
    deletedTemplateIDs: [],
    reminderPrefs: DEFAULT_REMINDER_PREFS,
    hapticEnabled: DEFAULT_HAPTIC_ENABLED,
    themeId: DEFAULT_THEME_ID,
    weightLogs: [],
    deletedWeightDates: [],
    planVersions: [],
    serverURL: "",
    selectedDate: todayString(),
    baselineToday: todayString(),
    lastRemoved: null,
    lastFeedback: null,
    dismissedDayTypeAskDate: null,
    dismissedWeighAskDate: null,
    syncState: "local",
    syncMessage: null,
    persistState: "saved",
    persistMessage: null,
    hydrated: false,

    hydrate: async () => {
      // 存储读取失败也必须完成 hydration（置 hydrated:true），否则 hydration 门控会永久卡加载。
      // Promise.allSettled 隔离各路读取：单路失败不丢弃其它成功读到的数据（尤其 STATE_KEY 的有效状态）。
      let storedURL: string | null = null;
      let storedStateRaw: string | null = null;
      let token: string | null = null;
      const [urlRes, stateRes, tokenRes] = await Promise.allSettled([
        jsonStore.read(SERVER_URL_KEY),
        jsonStore.read(STATE_KEY),
        tokenStore.read(),
      ]);
      if (urlRes.status === "fulfilled") storedURL = urlRes.value;
      if (stateRes.status === "fulfilled") storedStateRaw = stateRes.value;
      if (tokenRes.status === "fulfilled") token = tokenRes.value;
      const serverURL = token ? (storedURL ?? "").trim().replace(/\/+$/, "") : "";
      if (storedStateRaw) {
        try {
          const parsed = normalizeStoredState(JSON.parse(storedStateRaw));
          if (parsed) applyState(parsed.state);
        } catch {
          // 损坏的本地状态忽略，回退默认值
        }
      }
      // Web 一次性迁移：旧的 meal-meter-state-v1 → canonical SavedState。
      if (!storedStateRaw) {
        let webRaw: string | null = null;
        try {
          webRaw = await jsonStore.read(WEB_STATE_KEY);
        } catch {
          // 迁移读取失败忽略
        }
        if (webRaw) {
          try {
            const parsed = normalizeStoredState(JSON.parse(webRaw));
            if (parsed && parsed.kind === "web") {
              applyState(parsed.state);
              // 迁移后写回 canonical 状态，避免每次启动重复迁移（subscribe 的 isSameState 早退不触发）。
              enqueuePersist(snapshotState(get()));
            }
          } catch {
            // 忽略迁移失败
          }
        }
      }
      lastServerURL = serverURL;
      set({
        serverURL,
        hydrated: true,
        syncState: serverURL && token ? "synced" : "local",
      });
    },

    // 落到真实今天时同步 baselineToday（M1 修复）：否则「停在今天」的跨午夜判定会因基准陈旧而失准。
    setDate: (date) => set({ selectedDate: date, ...(date === todayString() ? { baselineToday: date } : {}) }),

    // 跨午夜校正：本地日期前进后刷新「今天」基准。
    // 停在旧今天（selectedDate === baselineToday）→ 跳到真实今天；
    // 正在翻历史（selectedDate 已离开基准）→ 只推进基准，不打断浏览。
    refreshTodayIfNeeded: () => {
      const next = todayString();
      const { baselineToday, selectedDate } = get();
      if (next === baselineToday) return;
      if (selectedDate === baselineToday) {
        set({ selectedDate: next, baselineToday: next });
      } else {
        set({ baselineToday: next });
      }
    },
    setDayType: (type) =>
      commit((state) => {
        const date = state.selectedDate;
        const recorded = state.entries.some((entry) => entry.dateKey === date);
        return {
          dayTypes: { ...state.dayTypes, [date]: type },
          // 已记录天按新 dayType 重冻结（用户心智：记录即冻结，切换只影响选中那天）；
          // 未记录天只写 dayTypes。同值重算出的快照与现值相等 → isSameState no-op 不卡 saving。
          dayTargets: recorded ? { ...state.dayTargets, [date]: freezeDayTarget(state.profile, type) } : state.dayTargets,
        };
      }),

    setTrainingDaysPerWeek: (days) =>
      commit(() => ({ trainingDaysPerWeek: normalizeTrainingDaysPerWeek(days) })),

    setReminderPrefs: (prefs) => commit(() => ({ reminderPrefs: resolveReminderPrefs(prefs) })),

    setHapticEnabled: (enabled) => commit(() => ({ hapticEnabled: resolveHapticEnabled(enabled) })),
    setThemeId: (themeId) => commit(() => ({ themeId: resolveThemeId(themeId) })),

    clearLogFeedback: () => {
      if (feedbackTimeout) {
        clearTimeout(feedbackTimeout);
        feedbackTimeout = null;
      }
      if (!get().lastFeedback) return;
      set({ lastFeedback: null });
    },

    dismissDayTypeAsk: () => set({ dismissedDayTypeAskDate: todayString() }),

    dismissWeighAsk: () => set({ dismissedWeighAskDate: todayString() }),

    upsertWeightLog: (input) =>
      commit((state) => {
        const today = todayString();
        if (!isWeightDateKey(input.dateKey) || input.dateKey > today) return {};
        const written = resolveWeightLogs([{ dateKey: input.dateKey, kg: input.kg, source: input.source ?? "manual" }])[0];
        if (!written) return {};
        const weightLogs = replaceWeightLog(state.weightLogs, written);
        const deletedWeightDates = state.deletedWeightDates.filter((dateKey) => dateKey !== written.dateKey);
        const nextKg = profileWeightAfterWeighIn(weightLogs, written, state.profile.weight);
        return {
          weightLogs,
          deletedWeightDates,
          profile: nextKg === state.profile.weight ? state.profile : { ...state.profile, weight: nextKg },
        };
      }),

    removeWeightLog: (dateKey) =>
      commit((state) => {
        if (!state.weightLogs.some((item) => item.dateKey === dateKey)) return {};
        const weightLogs = dropWeightLog(state.weightLogs, dateKey);
        const deletedWeightDates = resolveDeletedWeightDates([...state.deletedWeightDates, dateKey]);
        const nextKg = profileWeightAfterDelete(weightLogs, state.profile.weight);
        return {
          weightLogs,
          deletedWeightDates,
          profile: nextKg === state.profile.weight ? state.profile : { ...state.profile, weight: nextKg },
        };
      }),

    updateProfile: (key, value) =>
      commit((state) => withPlanVersion(state, { ...state.profile, [key]: value })),

    changePlan: (goal, timing) =>
      commit((state) => withPlanVersion(state, { ...state.profile, goal, timing })),

    // 整份 profile 一次提交（F0-03 草稿保存用），避免 6 个字段各触发一次 commit。
    // commit 的语义 no-op 检测保证「保存内容与当前相同」不标 dirty。
    // 我的页保存视为提交真实资料：未完成时一并标完成。
    // F3-04：goal/timing 变了才追加 planVersions；体重等立即写、不记版本。
    setProfile: (profile) =>
      commit((state) => ({ ...withPlanVersion(state, profile), setupCompleted: true })),

    completeSetup: ({ profile, trainingDaysPerWeek }) =>
      commit(() => ({
        profile,
        trainingDaysPerWeek: normalizeTrainingDaysPerWeek(trainingDaysPerWeek),
        setupCompleted: true,
      })),

    // 跳过 = 关模态，不写盘、不改资料；已完成也不回退。
    skipSetup: () => undefined,

    addFood: (food, grams, mealID) => {
      const cleanName = food.name.trim();
      if (!Number.isFinite(grams) || grams <= 0 || !cleanName) return;
      commitLog((state) => {
        // F0-07：展示与写入一致——mealID 既要合法又在当前方案餐次集合里，否则强制为当前方案第一餐。
        // UI 层已用 effectiveMealId 净化，此为兜底护栏（任何调用方都不产出幽灵条目）。
        const safeMealID = effectiveMealIdFor(mealID, mealsFor(state).map((meal) => meal.id));
        const update = {
          entries: [
            ...state.entries,
            { id: uuid(), dateKey: state.selectedDate, mealID: safeMealID, foodName: cleanName, grams, per100: food.per100, source: "manual" as const },
          ],
          // 首次记录餐食当天即冻结当日目标（之后改体重/方案不再回溯改写这一天）。
          dayTargets: freezeForDate(state, state.selectedDate),
          defaultPortions: withDefaultPortions(state.defaultPortions, [{ name: cleanName, grams }]),
        };
        return withLogFeedback(state, update);
      });
    },

    toggleFavorite: (name) =>
      commit((state) => {
        const key = foodNameKey(name);
        if (!key) return {};
        return { favorites: { ...state.favorites, [key]: state.favorites[key] !== true } };
      }),

    // F1-04：快照 selectedDate + 当前方案餐次的正数条目。空名/空餐 no-op。总是 append。
    saveMealTemplate: (mealID, name, dayType) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commit((state) => {
        const safeMealID = effectiveMealIdFor(mealID, mealsFor(state).map((meal) => meal.id));
        const items = state.entries
          .filter((entry) => entry.dateKey === state.selectedDate && entry.mealID === safeMealID && entry.grams > 0)
          .map((entry) => ({ foodName: entry.foodName, grams: entry.grams, per100: { ...entry.per100 } }));
        if (items.length === 0) return {};
        return {
          templates: [...state.templates, { id: uuid(), name: trimmed, dayType, items }],
        };
      });
    },

    updateMealTemplate: (id, name, dayType) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commit((state) => {
        const current = state.templates.find((template) => template.id === id);
        if (!current) return {};
        return {
          templates: state.templates.map((template) =>
            template.id === id ? { ...template, name: trimmed, dayType } : template,
          ),
        };
      });
    },

    removeMealTemplate: (id) =>
      commit((state) => {
        if (!state.templates.some((template) => template.id === id)) return {};
        return {
          templates: state.templates.filter((template) => template.id !== id),
          deletedTemplateIDs: [...new Set([...state.deletedTemplateIDs, id])],
        };
      }),

    // F1-05：同 id 不可变替换。换食物必须成对带 foodName+per100；不改 dateKey、不冻、不写 tombstone。
    updateEntry: (id, patch) =>
      commitLog((state) => {
        const current = state.entries.find((entry) => entry.id === id);
        if (!current) return {};
        const hasFoodName = patch.foodName !== undefined;
        const hasPer100 = patch.per100 !== undefined;
        if (hasFoodName !== hasPer100) return {};
        const nextName = hasFoodName ? (patch.foodName ?? "").trim() : current.foodName;
        if (!nextName) return {};
        if (patch.grams !== undefined && !(patch.grams > 0)) return {};
        const grams = patch.grams ?? current.grams;
        if (!(grams > 0)) return {};
        const mealID =
          patch.mealID !== undefined
            ? effectiveMealIdFor(patch.mealID, mealsFor(state).map((meal) => meal.id))
            : current.mealID;
        const per100 = hasPer100 && patch.per100 ? { ...patch.per100 } : current.per100;
        const sameMacro =
          per100.carbs === current.per100.carbs &&
          per100.protein === current.per100.protein &&
          per100.fat === current.per100.fat &&
          per100.kcal === current.per100.kcal;
        if (nextName === current.foodName && grams === current.grams && mealID === current.mealID && sameMacro) return {};
        return withLogFeedback(state, {
          entries: state.entries.map((entry) =>
            entry.id === id ? { ...current, foodName: nextName, grams, mealID, per100 } : entry,
          ),
          defaultPortions: withDefaultPortions(state.defaultPortions, [{ name: nextName, grams }]),
        });
      }),

    // F1-02：把预览草稿一次写入 selectedDate。新 uuid，不回读源 id，不回查目录。
    // F3-05：source 必传——加餐篮=manual，复制昨天=copy，套用模板=template。
    copyMealEntries: (mealID, drafts, source) => {
      const additions = drafts.filter((draft) => draft.grams > 0 && draft.foodName.trim());
      if (additions.length === 0) return;
      commitLog((state) => {
        const safeMealID = effectiveMealIdFor(mealID, mealsFor(state).map((meal) => meal.id));
        return withLogFeedback(state, {
          entries: [
            ...state.entries,
            ...additions.map((draft) => ({
              id: uuid(),
              dateKey: state.selectedDate,
              mealID: safeMealID,
              foodName: draft.foodName,
              grams: draft.grams,
              per100: { ...draft.per100 },
              source,
            })),
          ],
          dayTargets: freezeForDate(state, state.selectedDate),
          defaultPortions: withDefaultPortions(
            state.defaultPortions,
            additions.map((draft) => ({ name: draft.foodName, grams: draft.grams })),
          ),
        });
      });
    },

    removeEntry: (id) => {
      // 先判定/捕获被删条目（纯读），定时器副作用放 commit 之外（L1 修复，保持 updater 纯净）。
      const removed = get().entries.find((entry) => entry.id === id);
      if (!removed) return; // 找不到 → 纯 no-op（不塞幽灵 tombstone，也不触发 set）
      // F0-06：开启 8s 撤销窗口（删第二条重置计时；窗口到期自动清空）。
      if (undoTimeout) {
        clearTimeout(undoTimeout);
        undoTimeout = null;
      }
      undoTimeout = setTimeout(() => get().clearUndo(), UNDO_WINDOW_MS);
      (undoTimeout as { unref?: () => void })?.unref?.();
      commit((state) => {
        const entries = state.entries.filter((entry) => entry.id !== id);
        // 删除当天最后一条时同步移除当天快照（与 clearDay 对齐）：
        // 整天空后重新记录视为新的「首次记录」，不得沿用旧冻结目标（评审 HIGH）。
        const lastOnDate = !entries.some((entry) => entry.dateKey === removed.dateKey);
        const dayTargets = lastOnDate
          ? Object.fromEntries(Object.entries(state.dayTargets).filter(([key]) => key !== removed.dateKey))
          : state.dayTargets;
        return {
          deletedEntryIDs: [...new Set([...state.deletedEntryIDs, id])],
          entries,
          dayTargets,
          // 捕获删除瞬间该天快照：撤销时仅当天仍空才恢复，避免旧冻结覆盖窗口内补记的新冻结。
          lastRemoved: { entry: removed, dayTarget: state.dayTargets[removed.dateKey] },
        };
      });
    },

    undoRemoval: () => {
      const { lastRemoved } = get();
      if (!lastRemoved) return; // 空指针直接短路，纯 no-op
      if (undoTimeout) {
        clearTimeout(undoTimeout);
        undoTimeout = null;
      }
      commit((state) => {
        const { entry, dayTarget } = lastRemoved;
        const dateHasEntries = state.entries.some((item) => item.dateKey === entry.dateKey);
        return {
          entries: [...state.entries, entry],
          deletedEntryIDs: state.deletedEntryIDs.filter((id) => id !== entry.id),
          // 仅当天仍空（快照被移除且期间没有补记）才恢复旧快照；
          // 窗口内已补记（触发新冻结）→ 保留新快照，不覆盖。
          dayTargets: !dateHasEntries && dayTarget ? { ...state.dayTargets, [entry.dateKey]: dayTarget } : state.dayTargets,
          lastRemoved: null,
        };
      });
    },

    // 非 commit：只动非持久化字段（lastRemoved 不在 snapshotState 白名单），不标 dirty 不写盘。
    clearUndo: () => {
      if (undoTimeout) {
        clearTimeout(undoTimeout);
        undoTimeout = null;
      }
      if (!get().lastRemoved) return;
      set({ lastRemoved: null });
    },

    clearDay: () => {
      commit((state) => {
        const today = state.selectedDate;
        const removedIds = state.entries.filter((entry) => entry.dateKey === today).map((entry) => entry.id);
        return {
          deletedEntryIDs: [...new Set([...state.deletedEntryIDs, ...removedIds])],
          entries: state.entries.filter((entry) => entry.dateKey !== today),
          dayTypes: Object.fromEntries(Object.entries(state.dayTypes).filter(([key]) => key !== today)),
          // 清空当天同时移除当天快照（快照与 entry 同生同灭）。
          dayTargets: Object.fromEntries(Object.entries(state.dayTargets).filter(([key]) => key !== today)),
        };
      });
      // 清空不可撤销（只靠确认保护）；Snackbar 一并收起，避免与单条撤销打架。
      get().clearUndo();
    },

    addCustomFood: (name, category, per100) =>
      commit((state) => {
        const trimmed = name.trim();
        if (!trimmed) return {};
        const key = foodNameKey(trimmed);
        const replaced = key ? state.customFoods.filter((food) => foodNameKey(food.name) === key) : [];
        const kept = key ? state.customFoods.filter((food) => foodNameKey(food.name) !== key) : state.customFoods;
        return {
          customFoods: [...kept, { id: `custom-${uuid()}`, name: trimmed, category, per100: fillKcal(per100) }],
          ...(replaced.length > 0
            ? { deletedFoodIDs: [...new Set([...state.deletedFoodIDs, ...replaced.map((food) => food.id)])] }
            : {}),
        };
      }),

    // 同 id 覆盖目录项。不改 entries（历史快照）。同名其他自定义写 tombstone。
    updateCustomFood: (id, name, per100) =>
      commit((state) => {
        const current = state.customFoods.find((food) => food.id === id);
        if (!current) return {};
        const nextName = name.trim();
        if (!nextName) return {};
        const nextPer100 = fillKcal(per100);
        const sameMacro =
          nextPer100.carbs === current.per100.carbs &&
          nextPer100.protein === current.per100.protein &&
          nextPer100.fat === current.per100.fat &&
          nextPer100.kcal === current.per100.kcal;
        if (nextName === current.name && sameMacro) return {};
        const nextKey = foodNameKey(nextName);
        const replaced = nextKey
          ? state.customFoods.filter((food) => food.id !== id && foodNameKey(food.name) === nextKey)
          : [];
        const customFoods = (
          nextKey ? state.customFoods.filter((food) => food.id === id || foodNameKey(food.name) !== nextKey) : state.customFoods
        )
          .map((food) => (food.id === id ? { ...current, name: nextName, per100: { ...nextPer100 } } : food));
        const oldKey = foodNameKey(current.name);
        let favorites = state.favorites;
        let defaultPortions = state.defaultPortions;
        if (oldKey && nextKey && oldKey !== nextKey) {
          if (state.favorites[oldKey] === true) {
            favorites = { ...state.favorites, [nextKey]: true, [oldKey]: false };
          }
          if (state.defaultPortions[oldKey] !== undefined && state.defaultPortions[nextKey] === undefined) {
            defaultPortions = { ...state.defaultPortions, [nextKey]: state.defaultPortions[oldKey] };
          }
        }
        return {
          customFoods,
          ...(replaced.length > 0
            ? { deletedFoodIDs: [...new Set([...state.deletedFoodIDs, ...replaced.map((food) => food.id)])] }
            : {}),
          favorites,
          defaultPortions,
        };
      }),

    removeCustomFood: (id) =>
      commit((state) => {
        if (!state.customFoods.some((food) => food.id === id)) return {};
        return {
          deletedFoodIDs: [...new Set([...state.deletedFoodIDs, id])],
          customFoods: state.customFoods.filter((food) => food.id !== id),
        };
      }),

    addEstimate: (estimate, mealID, saveFlags, original) =>
      commitLog((state) => {
        // F0-07：0 克/空名成分不入餐、不污染食材库（saveFlags 按下标对齐，跳过不影响其余 flag）。
        // F3-05：original 按下标对齐服务端刚返回的克隆；无效则省略字段，不写 undefined。
        const safeMealID = effectiveMealIdFor(mealID, mealsFor(state).map((meal) => meal.id));
        let customFoods = state.customFoods;
        let deletedFoodIDs = state.deletedFoodIDs;
        const additions: SavedEntry[] = [];
        estimate.ingredients.forEach((ingredient, index) => {
          const cleanName = ingredient.name.trim();
          if (ingredient.grams <= 0 || !cleanName) return;
          const per100 = per100For(ingredient.grams, ingredient);
          const originalSnap = entryOriginalFromIngredient(original?.ingredients[index]);
          additions.push({
            id: uuid(),
            dateKey: state.selectedDate,
            mealID: safeMealID,
            foodName: cleanName,
            grams: ingredient.grams,
            per100,
            source: "ai",
            ...(originalSnap ? { original: originalSnap } : {}),
          });
          if (saveFlags[index]) {
            const ingKey = foodNameKey(cleanName);
            const replaced = ingKey ? customFoods.filter((food) => foodNameKey(food.name) === ingKey) : [];
            deletedFoodIDs = [...new Set([...deletedFoodIDs, ...replaced.map((food) => food.id)])];
            if (ingKey) {
              customFoods = customFoods.filter((food) => foodNameKey(food.name) !== ingKey);
            }
            customFoods = [...customFoods, { id: `custom-${uuid()}`, name: cleanName, category: "我的食材", per100: fillKcal(per100) }];
          }
        });
        const update = {
          entries: [...state.entries, ...additions],
          customFoods,
          deletedFoodIDs,
          // 实际新增了成分才冻结（空成分估计不落餐、不冻结）。
          dayTargets: additions.length > 0 ? freezeForDate(state, state.selectedDate) : state.dayTargets,
          defaultPortions: withDefaultPortions(
            state.defaultPortions,
            additions.map((entry) => ({ name: entry.foodName, grams: entry.grams })),
          ),
        };
        return additions.length > 0 ? withLogFeedback(state, update) : update;
      }),

    retryPersist: async () => {
      set({ persistState: "saving", persistMessage: null });
      await enqueuePersist(snapshotState(get()));
    },

    pair: async (serverURL, pairingCode) => {
      set({ syncState: "syncing", syncMessage: null });
      try {
        await ServerAPI.pair(serverURL, pairingCode);
      } catch (error) {
        const message = error instanceof Error ? error.message : "配对失败，请检查配对码与网络。";
        const code: ServerErrorCode = error instanceof ServerAPI.ServerAPIError ? error.code : "server";
        set({ syncState: "error", syncMessage: message });
        return code;
      }
      const trimmed = serverURL.trim().replace(/\/+$/, "");
      set({ serverURL: trimmed });
      try {
        await get().syncNow();
      } catch {
        // 配对已成功落盘 token/serverURL；首次同步失败已由 syncNow 写入 syncState/syncMessage，保留已配对态。
      }
      return null;
    },

    disconnectServer: async () => {
      invalidateSync();
      await ServerAPI.disconnect();
      invalidateSync();
      // 同时清除 serverURL：配对完全解除，之后编辑按「未配对」处理（local），
      // 否则 nextSyncOnLocalEdit 只看 serverURL 会把断开后的编辑误判为 dirty（syncNow 又会因无 token 抛 notPaired）。
      set({ serverURL: "", syncState: "local", syncMessage: null });
    },

    syncNow: async () => {
      if (syncInFlight) return syncInFlight;
      const epoch = syncEpoch;
      const controller = new AbortController();
      syncAbortController = controller;
      const run = (async () => {
        const isStale = () => epoch !== syncEpoch || controller.signal.aborted || !get().serverURL;
        const token = await tokenStore.read();
        if (isStale()) return;
        const serverURL = get().serverURL;
        if (!token || !serverURL) throw ServerAPI.ServerAPIError.notPaired();
        set({ syncState: "syncing", syncMessage: null });
        try {
          let remote = await ServerAPI.fetchState(serverURL, controller.signal);
          if (isStale()) return;
          // 关键：用「当前最新」本地状态合并，而非同步开始时的旧快照。
          // 服务端新库 / wipe 后 state 为 `{}`（非 null），用 normalizeImport 识别有效 SavedState，空对象视为无远端状态。
          const remoteState = normalizeImport(remote.state);
          let merged = remoteState ? merge(snapshotState(get()), remoteState) : snapshotState(get());
          let pushVersion = remote.version;
          for (let attempt = 0; ; attempt += 1) {
            try {
              remote = await ServerAPI.pushState(serverURL, merged, pushVersion, controller.signal);
              break;
            } catch (error) {
              if (isStale()) return;
              if (
                attempt < MAX_SYNC_CONFLICT_RETRIES &&
                error instanceof ServerAPI.ServerAPIError &&
                error.code === "conflict" &&
                error.envelope
              ) {
                const conflictState = normalizeImport(error.envelope.state);
                const latestLocal = snapshotState(get());
                merged = conflictState ? merge(merge(latestLocal, merged), conflictState) : merge(latestLocal, merged);
                pushVersion = error.envelope.version;
                continue;
              }
              throw error;
            }
          }
          if (isStale()) return;
          // apply 前用最新本地状态合并（含 push 在途的新操作），避免同步结果覆盖丢失。
          // merge 的 tombstone 语义保证同步期间删除的条目也不会被复活。
          const pushed = normalizeImport(remote.state) ?? merged; // 服务端现持有的状态
          const applied = merge(snapshotState(get()), pushed);
          const stillDirty = !isSameState(applied, pushed); // 同步在途有本地改动 → 保持 dirty，不谎报已同步
          applyState(applied);
          set({ syncState: stillDirty ? "dirty" : "synced" });
        } catch (error) {
          if (isStale()) return;
          const message = error instanceof Error ? error.message : "同步失败，请检查网络。";
          set({ syncState: "error", syncMessage: message });
          throw error;
        }
      })();
      const tracked = run.finally(() => {
        if (syncInFlight === tracked) syncInFlight = null;
        if (syncAbortController === controller) syncAbortController = null;
      });
      syncInFlight = tracked;
      return tracked;
    },

    // F0-08 数据权利：导出 / 导入 / 删除本机+服务端
    exportJSON: () => JSON.stringify(snapshotState(get()), null, 2),

    importState: (text) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return { ok: false, error: "无法识别的备份文件。" };
      }
      const state = normalizeImport(parsed);
      if (!state) return { ok: false, error: "无法识别的备份文件。" };
      invalidateSync();
      applyState(state);
      set((current) => ({ syncState: current.serverURL ? "dirty" : "local", syncMessage: null }));
      enqueuePersist(snapshotState(get()));
      return { ok: true };
    },

    wipeAllData: async () => {
      invalidateSync();
      const serverURL = get().serverURL;
      if (serverURL) {
        // 服务端删除也会撤销请求方 token；若其它设备已先行删除/撤销导致本机 token 失效，放行继续清本地，其余错误抛给 UI。
        try {
          await ServerAPI.deleteServerData(serverURL);
        } catch (error) {
          const alreadyRevoked =
            error instanceof ServerAPI.ServerAPIError &&
            (error.code === "notPaired" || error.message === "设备令牌无效或已撤销");
          if (!alreadyRevoked) throw error;
        }
      }
      // 抑制 subscribe 并等待排队写盘结束后再删盘：否则未完成的写入或 set 默认态会把 STATE_KEY/SERVER_URL_KEY 写回。
      suppressPersist = true;
      persistSeq += 1;
      serverURLSeq += 1;
      try {
        invalidateSync();
        await persistChain.catch(() => undefined);
        await tokenStore.delete();
        await jsonStore.remove(STATE_KEY);
        await jsonStore.remove(SERVER_URL_KEY);
        lastServerURL = null;
        if (undoTimeout) {
          clearTimeout(undoTimeout);
          undoTimeout = null;
        }
        if (feedbackTimeout) {
          clearTimeout(feedbackTimeout);
          feedbackTimeout = null;
        }
        set({
          profile: DEFAULT_PROFILE,
          entries: [],
          customFoods: [],
          dayTypes: {},
          dayTargets: {},
          deletedEntryIDs: [],
          deletedFoodIDs: [],
          setupCompleted: false,
          trainingDaysPerWeek: null,
          favorites: {},
          defaultPortions: {},
          templates: [],
          deletedTemplateIDs: [],
          reminderPrefs: DEFAULT_REMINDER_PREFS,
          hapticEnabled: DEFAULT_HAPTIC_ENABLED,
          themeId: DEFAULT_THEME_ID,
          weightLogs: [],
          deletedWeightDates: [],
          planVersions: [],
          serverURL: "",
          selectedDate: todayString(),
          baselineToday: todayString(),
          lastRemoved: null,
          lastFeedback: null,
          dismissedDayTypeAskDate: null,
          dismissedWeighAskDate: null,
          syncState: "local",
          syncMessage: null,
          persistState: "saved",
          persistMessage: null,
        });
      } finally {
        suppressPersist = false;
      }
    },
  };
});

// ---- 派生选择器（不进 store，保持状态精简）----

export function effectiveDayType(state: MealStoreState): DayType {
  return dayTypeForDate(state, state.selectedDate);
}

export function copySourcesFor(state: MealStoreState, mealID: string): CopySource[] {
  return findCopySources({
    selectedDate: state.selectedDate,
    mealID,
    entries: state.entries,
    dayTargets: state.dayTargets,
    dayTypes: state.dayTypes,
    timing: state.profile.timing,
    setupCompleted: state.setupCompleted,
    trainingDaysPerWeek: state.trainingDaysPerWeek,
  });
}

export function effectiveSituation(state: MealStoreState): DaySituation {
  return situationForDate(state, state.selectedDate);
}

export function dailyTarget(state: MealStoreState): Macro {
  const snap = state.dayTargets[state.selectedDate];
  if (snap) return snap.target; // 冻结天目标永不变；per-meal target、SummaryCard、hero 都走这里 → 自动继承
  return targetsFor(state.profile, dayTypeForDate(state, state.selectedDate));
}

export function mealsForDate(state: MealStoreState, dateKey: string): MealPreset[] {
  const timing = state.dayTargets[dateKey]?.timing ?? state.profile.timing;
  return mealsForPlan(timing, dayTypeForDate(state, dateKey));
}

export function mealsFor(state: MealStoreState): MealPreset[] {
  return mealsForDate(state, state.selectedDate);
}

export function upcomingFiresFromStore(state: MealStoreState, nowMs: number): ReminderFire[] {
  const today = keyForDate(new Date(nowMs));
  const tomorrow = shiftDate(today, 1);
  return [today, tomorrow].flatMap((dateKey) =>
    nextReminderFires({
      prefs: state.reminderPrefs,
      meals: mealsForDate(state, dateKey),
      entries: state.entries,
      dateKey,
      nowMs,
    }),
  );
}

// F2-02：日终总结。无快照 → null。不要当 Zustand selector（每次新对象，#185）。
export function daySummaryFor(state: MealStoreState): DaySummary | null {
  return summarizeDay({
    snapshot: state.dayTargets[state.selectedDate],
    entries: state.entries.filter((entry) => entry.dateKey === state.selectedDate),
    fallbackTiming: state.profile.timing,
  });
}

export type WeekSummaryState = Pick<
  MealStoreState,
  "entries" | "dayTargets" | "dayTypes" | "profile" | "setupCompleted" | "trainingDaysPerWeek" | "weightLogs"
>;

// F3-02：7 日执行周报。派生、不写盘。不要当 Zustand selector（每次新对象，#185）。
export function weekSummaryFor(state: WeekSummaryState, asOf = todayString()): WeekSummary {
  return summarizeWeek({
    asOf,
    entries: state.entries,
    dayTargets: state.dayTargets,
    dayTypes: state.dayTypes,
    fallbackTiming: state.profile.timing,
    setupCompleted: state.setupCompleted,
    trainingDaysPerWeek: state.trainingDaysPerWeek,
    weightLogs: state.weightLogs,
  });
}

// customFoods 优先，内置 FOODS 按 foodNameKey 去重（与 Web/MealStore.foods 一致）。
export function availableFoods(state: MealStoreState) {
  const customNames = new Set(state.customFoods.map((food) => foodNameKey(food.name)));
  const custom = state.customFoods.map((food) => {
    const per100 = fillKcal(food.per100);
    return { id: food.id, name: food.name, category: food.category, ...per100 };
  });
  const builtin = FOODS.filter((food) => !customNames.has(foodNameKey(food.name)));
  return [...custom, ...builtin];
}

export function recentsForMeal(state: MealStoreState, mealID: string): RecentFood[] {
  return recentFoodsForMeal(state.entries, mealID);
}

export function favoriteFoods(state: MealStoreState) {
  return availableFoods(state).filter((food) => isFavorite(food.name, state.favorites));
}

export function templatesFor(state: MealStoreState): SavedMealTemplate[] {
  return sortTemplatesForDayType(state.templates, effectiveDayType(state));
}

// profile 页标题永远显示当前方案（不显示冻结天的 label）；今日页用 activePlanLabel。
export function planLabel(state: MealStoreState): string {
  return planLabelFor(state.profile);
}

// 今日页标题用：冻结天显示冻结时的方案，未冻结天显示当前方案。
export function activePlanLabel(state: MealStoreState): string {
  return state.dayTargets[state.selectedDate]?.planLabel ?? planLabelFor(state.profile);
}

export type HistoryRow = {
  dateKey: string;
  total: Macro;
  dayType: DayType;
  pending: boolean;
  target: Macro;
  planLabel: string | null;
  recomputed: boolean;
  completion: number;
};

// F0-05 历史行构建器：冻结天用快照 target/planLabel（recomputed=false）；
// 无快照的旧数据天按当前 profile 重算并标记 recomputed（UI 显示「按当前方案重算」）。
export function buildHistoryRows(
  entries: SavedEntry[],
  dayTypes: Record<string, DayType>,
  dayTargets: Record<string, DayTargetSnapshot>,
  profile: Profile,
  extras: { setupCompleted?: boolean; trainingDaysPerWeek?: number | null } = {},
): HistoryRow[] {
  const byDate = new Map<string, SavedEntry[]>();
  for (const entry of entries) {
    const list = byDate.get(entry.dateKey) ?? [];
    list.push(entry);
    byDate.set(entry.dateKey, list);
  }
  const input = {
    dayTargets,
    dayTypes,
    timing: profile.timing,
    setupCompleted: extras.setupCompleted ?? false,
    trainingDaysPerWeek: extras.trainingDaysPerWeek ?? null,
  };
  return [...byDate.entries()]
    .filter(([, list]) => list.length > 0)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([dateKey, list]) => {
      const snap = dayTargets[dateKey];
      const situation = daySituationOnDate(dateKey, input);
      const dayType = dayTypeOnDate(dateKey, input);
      const total = sumSaved(list);
      const target = snap?.target ?? targetsFor(profile, dayType);
      return {
        dateKey,
        total,
        dayType,
        pending: situation === "pending",
        target,
        planLabel: snap?.planLabel ?? null,
        recomputed: !snap && situation !== "pending",
        completion: target.kcal ? Math.round((total.kcal / target.kcal) * 100) : 0,
      };
    });
}

export function calcFor(state: MealStoreState) {
  return calculate(state.profile);
}
