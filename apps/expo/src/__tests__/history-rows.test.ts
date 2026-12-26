/// <reference types="jest" />
import { DEFAULT_PROFILE, planLabelFor, targetsFor, type DayTargetSnapshot, type SavedEntry } from "@diet/domain";
import { buildHistoryRows } from "../store/mealStore";

// mealStore 传递导入 persist → AsyncStorage/SecureStore（原生模块，jest 下为 null），必须打桩。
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

// F0-05：历史行构建器纯函数测试。冻结天用快照 target/planLabel；旧数据天标 recomputed。

const entry = (id: string, dateKey: string): SavedEntry => ({
  id,
  dateKey,
  mealID: "lunch",
  foodName: "熟米饭",
  grams: 100,
  per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 },
});

const snap = (overrides: Partial<DayTargetSnapshot> = {}): DayTargetSnapshot => ({
  dayType: "training",
  target: targetsFor(DEFAULT_PROFILE, "training"),
  planLabel: planLabelFor(DEFAULT_PROFILE),
  weight: 73,
  ...overrides,
});

test("冻结天用快照 target + planLabel，recomputed=false", () => {
  const rows = buildHistoryRows([entry("1", "2026-08-06")], {}, { "2026-08-06": snap() }, DEFAULT_PROFILE);
  expect(rows).toHaveLength(1);
  const row = rows[0];
  expect(row.dayType).toBe("training");
  expect(row.target).toEqual(snap().target);
  expect(row.planLabel).toBe(snap().planLabel);
  expect(row.recomputed).toBe(false);
});

test("旧数据天（无快照）recomputed=true、planLabel=null、target 按当前 profile 实时算", () => {
  const rows = buildHistoryRows([entry("1", "2026-08-06")], { "2026-08-06": "rest" }, {}, DEFAULT_PROFILE);
  expect(rows).toHaveLength(1);
  const row = rows[0];
  expect(row.recomputed).toBe(true);
  expect(row.planLabel).toBeNull();
  expect(row.target).toEqual(targetsFor(DEFAULT_PROFILE, "rest"));
  expect(row.dayType).toBe("rest");
});

test("dayType 回退链：dayTypes → timing none→rest → 默认 training", () => {
  const a = buildHistoryRows([entry("1", "2026-08-06")], {}, {}, DEFAULT_PROFILE);
  expect(a[0].dayType).toBe("training");
  const b = buildHistoryRows([entry("1", "2026-08-06")], {}, {}, { ...DEFAULT_PROFILE, timing: "none" });
  expect(b[0].dayType).toBe("rest");
  const c = buildHistoryRows([entry("1", "2026-08-06")], { "2026-08-06": "rest" }, {}, DEFAULT_PROFILE);
  expect(c[0].dayType).toBe("rest");
});

test("completion 用快照 target 计算，与当前 profile 无关", () => {
  const frozen = snap();
  const rows = buildHistoryRows([entry("1", "2026-08-06")], {}, { "2026-08-06": frozen }, { ...DEFAULT_PROFILE, weight: 120 });
  expect(rows[0].completion).toBe(Math.round((133 / frozen.target.kcal) * 100));
  // 若未冻结会按 weight=120 重算 → 完成率不同；冻结保证历史完成率不漂移
  const recomputed = buildHistoryRows([entry("1", "2026-08-06")], {}, {}, { ...DEFAULT_PROFILE, weight: 120 });
  expect(recomputed[0].completion).not.toBe(rows[0].completion);
});

test("已完成设置、缺 dayTypes → 待确认，dayType 为 rest 不是 training", () => {
  const rows = buildHistoryRows([entry("1", "2026-08-06")], {}, {}, DEFAULT_PROFILE, {
    setupCompleted: true,
    trainingDaysPerWeek: 4,
  });
  expect(rows[0].pending).toBe(true);
  expect(rows[0].dayType).toBe("rest");
  expect(rows[0].recomputed).toBe(false);
});

test("按日期降序、无 entries 的日期不产生行", () => {
  const rows = buildHistoryRows(
    [entry("1", "2026-08-06"), entry("2", "2026-08-08")],
    { "2026-08-07": "rest" }, // 该天无 entries，忽略
    {},
    DEFAULT_PROFILE,
  );
  expect(rows.map((r) => r.dateKey)).toEqual(["2026-08-08", "2026-08-06"]);
  expect(rows.every((r) => r.total.kcal === 133)).toBe(true);
});
