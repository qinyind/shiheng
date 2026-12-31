import type {
  DateKey,
  DayStatus,
  TdeeCalibrationStatus,
  TdeeSkipReason,
  TrendPoint,
  WeightFluctuation,
  WeightSource,
} from "./contracts.ts";
import { shiftDate } from "./dates.ts";
import { round } from "./numbers.ts";

/**
 * 20日趋势体重 EMA 与动态 TDEE 能量反推引擎（含 4 条熔断护栏）
 *
 * 权威依据：
 * 1. EMA 平滑系数（20 日 span）：alpha = 2 / (N + 1) = 2 / 21 ≈ 0.095238
 * 2. Winsorization 鲁棒截尾（Tukey 1962）：单日称重偏离前日 EMA 超 ±2.0 kg 自动截尾至 EMA ± 2.0 kg
 * 3. Hall, K. D. (2008) Int J Obes 32:573-576 / Wishnofsky (1958)：体组织稳态能量密度 ≈ 7700 kcal / kg
 *    14 天窗口差分：TDEE_obs = avgIntakeKcal - (ΔW_trend * 7700) / windowDays
 * 4. 渐进阻尼更新：TDEE_next = TDEE_curr + lambda * (TDEE_obs - TDEE_curr)，lambda = 0.20；
 *    切换目标/聚餐重置 14 天内或周低置信度 AI 估算热量占比 > 40% 时 lambda 减半至 0.10。
 * 5. 四条熔断护栏：
 *    ① 前 14 天冷启动锁定；
 *    ② 近 7 天有效称重 ≥ 3 天 且 完整记餐 (dayStatus==='complete') ≥ 5 天（rough/skipped/feast 剔除）；
 *    ③ 单周调幅夹紧 ±min(100 kcal, currentTdee * 3.5%)；
 *    ④ 不达门槛不更新，返回明确跳过原因与护栏计数。
 */

export const TREND_EMA_SPAN_DAYS = 20;
export const TREND_EMA_ALPHA = 2 / (TREND_EMA_SPAN_DAYS + 1); // 2/21 ≈ 0.095238
export const TREND_EMA_WARMUP_DAYS = 180;
export const DEFAULT_MAX_TREND_SPAN_DAYS = 90 + TREND_EMA_WARMUP_DAYS;
export const WEIGHT_WINSORIZE_LIMIT_KG = 2.0;

export const BODY_TISSUE_KCAL_PER_KG = 7700;
export const ADAPTIVE_WINDOW_DAYS = 14;
export const BASE_DAMPING_LAMBDA = 0.2;
export const HALVED_DAMPING_LAMBDA = 0.1;

export const COLD_START_LOCK_DAYS = 14;
export const MIN_RECENT_7D_WEIGH_INS = 3;
export const MIN_RECENT_7D_COMPLETE_DAYS = 5;
export const MAX_WEEKLY_TDEE_DELTA_KCAL = 100;
export const MAX_WEEKLY_TDEE_DELTA_PCT = 0.035;
export const LOW_CONFIDENCE_SHARE_DAMPING_THRESHOLD = 0.4;
export const GOAL_OR_FEAST_RESET_DAMPING_DAYS = 14;

export interface RawWeightSample {
  date: DateKey;
  weightKg: number;
  bodyFatPct?: number | null;
  source?: WeightSource;
}

export interface DailyIntakeRecord {
  date: DateKey;
  totalKcal: number;
  lowConfidenceKcal?: number;
  dayStatus: DayStatus;
}

export function daysBetween(startDate: DateKey, endDate: DateKey): number {
  const startMs = Date.parse(`${startDate}T12:00:00Z`);
  const endMs = Date.parse(`${endDate}T12:00:00Z`);
  return Math.round((endMs - startMs) / 86_400_000);
}

/**
 * 构建完整日历序列的 20 日 EMA 趋势体重曲线（对齐 #12 TrendPointSchema）：
 * - 缺失日采用前后实测点线性插值（标记 interpolated: true）
 * - 偏离前日 EMA 超过 ±2.0 kg 的单日实测值自动 Winsorize 截尾（标记 winsorized: true）
 */
export function computeWeightTrendSeries(
  samples: readonly RawWeightSample[],
  options?: { asOfDate?: DateKey; maxSpanDays?: number },
): TrendPoint[] {
  if (samples.length === 0) return [];

  const asOfDate = options?.asOfDate;
  const byDate = new Map<DateKey, RawWeightSample>();
  for (const s of samples) {
    if (Number.isFinite(s.weightKg) && s.weightKg > 0 && (!asOfDate || s.date <= asOfDate)) {
      byDate.set(s.date, s);
    }
  }
  const sortedDates = [...byDate.keys()].sort();
  if (sortedDates.length === 0) return [];

  const firstObservedDate = sortedDates[0];
  const lastObservedDate = sortedDates[sortedDates.length - 1];
  const endDate = asOfDate ?? lastObservedDate;

  const maxSpanDays = Math.max(
    0,
    Math.floor(
      typeof options?.maxSpanDays === "number" && Number.isFinite(options.maxSpanDays)
        ? options.maxSpanDays
        : DEFAULT_MAX_TREND_SPAN_DAYS,
    ),
  );
  const minAllowedStartDate = shiftDate(endDate, -maxSpanDays);
  const calcStartDate =
    firstObservedDate < minAllowedStartDate ? minAllowedStartDate : firstObservedDate;

  const totalSpan = Math.max(0, daysBetween(calcStartDate, endDate));
  const series: TrendPoint[] = [];
  let ptr = 0;
  let prevEma = 0;

  for (let i = 0; i <= totalSpan; i++) {
    const date = shiftDate(calcStartDate, i);
    while (ptr < sortedDates.length && sortedDates[ptr] < date) {
      ptr++;
    }

    const isObserved = ptr < sortedDates.length && sortedDates[ptr] === date;
    const sample = isObserved ? byDate.get(date)! : undefined;
    const rawWeightKg = sample ? round(sample.weightKg, 2) : null;
    const interpolated = rawWeightKg === null;

    let interpWeight: number;
    if (sample) {
      interpWeight = sample.weightKg;
    } else {
      const prevSample = ptr > 0 ? byDate.get(sortedDates[ptr - 1])! : null;
      const nextSample = ptr < sortedDates.length ? byDate.get(sortedDates[ptr])! : null;
      if (prevSample && nextSample) {
        const gap = daysBetween(prevSample.date, nextSample.date);
        const step = daysBetween(prevSample.date, date);
        interpWeight =
          gap > 0
            ? prevSample.weightKg + ((nextSample.weightKg - prevSample.weightKg) * step) / gap
            : prevSample.weightKg;
      } else if (prevSample) {
        interpWeight = prevSample.weightKg;
      } else {
        interpWeight = nextSample!.weightKg;
      }
    }

    let effectiveInput = interpWeight;
    let winsorized = false;

    if (i === 0) {
      prevEma = interpWeight;
    } else {
      const diff = interpWeight - prevEma;
      if (rawWeightKg !== null && Math.abs(diff) > WEIGHT_WINSORIZE_LIMIT_KG) {
        winsorized = true;
        effectiveInput = prevEma + Math.sign(diff) * WEIGHT_WINSORIZE_LIMIT_KG;
      }
      prevEma = prevEma + TREND_EMA_ALPHA * (effectiveInput - prevEma);
    }

    series.push({
      date,
      rawWeightKg,
      emaWeightKg: round(prevEma, 2),
      winsorized,
      interpolated,
      bodyFatPct: sample?.bodyFatPct ?? null,
      source: sample?.source ?? null,
    });
  }

  return series;
}

/**
 * 为趋势页生成昨日/最新体重水分波动解释气泡（对齐 #12 WeightFluctuationSchema）
 */
export function summarizeLatestWeightFluctuation(
  series: readonly TrendPoint[],
): WeightFluctuation | null {
  const observed = series.filter((p) => p.rawWeightKg !== null);
  if (observed.length === 0) return null;
  const latest = observed[observed.length - 1];
  const prev = observed.length >= 2 ? observed[observed.length - 2] : null;
  const deltaKg = prev ? round(latest.rawWeightKg! - prev.rawWeightKg!, 2) : 0;
  const emaDeltaKg = round(latest.rawWeightKg! - latest.emaWeightKg, 2);
  const likelyWaterRetention =
    latest.winsorized || Math.abs(deltaKg) >= 0.8 || Math.abs(emaDeltaKg) >= 1.0;

  let status: "steady" | "water_spike" | "water_drop" = "steady";
  let label = "趋势平稳";
  let explanation = `当前称重贴近 20 日趋势线（差值 ${emaDeltaKg >= 0 ? "+" : ""}${emaDeltaKg} kg），状态平稳`;

  if (latest.winsorized || deltaKg >= 0.8) {
    status = emaDeltaKg < 0 && !latest.winsorized ? "water_drop" : "water_spike";
    label = latest.winsorized ? "单日异常波动已平滑" : `昨日波动 +${deltaKg} kg（多为水分）`;
    explanation = latest.winsorized
      ? `单日偏离趋势线 ${emaDeltaKg > 0 ? "+" : ""}${emaDeltaKg} kg，已按 ±2.0 kg 自动截尾，多为钠盐或糖原储水`
      : `较上次上涨 +${deltaKg} kg，大概率是碳水糖原或外食钠盐储水，20 日趋势线仍稳健`;
  } else if (deltaKg <= -0.8) {
    status = "water_drop";
    label = `昨日回落 ${deltaKg} kg（水分排出）`;
    explanation = `较上次回落 ${deltaKg} kg，属于正常体液波动，以 20 日趋势线判断减脂节奏更准`;
  }

  return {
    date: latest.date,
    deltaKg,
    emaDeltaKg,
    status,
    likelyWaterRetention,
    label,
    explanation,
  };
}

export interface AdaptiveTdeeInput {
  asOfDate: DateKey;
  trackingStartDate: DateKey;
  currentTdeeKcal: number;
  weights: readonly RawWeightSample[];
  dailyIntakes: readonly DailyIntakeRecord[];
  lastGoalChangeOrResetDate?: DateKey | null;
}

/**
 * 14 天窗口动态 TDEE 反推与四条熔断护栏判定（对齐 #12 TdeeCalibrationStatusSchema）
 */
export function calibrateAdaptiveTdee(input: AdaptiveTdeeInput): TdeeCalibrationStatus {
  const daysTracked = Math.max(0, daysBetween(input.trackingStartDate, input.asOfDate));
  const maxWeeklyStepKcal = round(
    Math.min(MAX_WEEKLY_TDEE_DELTA_KCAL, input.currentTdeeKcal * MAX_WEEKLY_TDEE_DELTA_PCT),
    0,
  );

  // 近 7 天门槛窗口：[asOfDate - 6, asOfDate]
  const recent7Start = shiftDate(input.asOfDate, -6);
  const recent7WeightDates = new Set(
    input.weights
      .filter(
        (w) => w.date >= recent7Start && w.date <= input.asOfDate && Number.isFinite(w.weightKg),
      )
      .map((w) => w.date),
  );
  const weighInsLast7d = recent7WeightDates.size;

  const recent7Intakes = input.dailyIntakes.filter(
    (d) => d.date >= recent7Start && d.date <= input.asOfDate,
  );
  const recent7Complete = recent7Intakes.filter((d) => d.dayStatus === "complete");
  const completeMealDaysLast7d = recent7Complete.length;

  // 近 14 天剔除的残缺/聚餐/跳过天数
  const intakeStartDate = shiftDate(input.asOfDate, -(ADAPTIVE_WINDOW_DAYS - 1));
  const excludedDaysLast14d = input.dailyIntakes.filter(
    (d) =>
      d.date >= intakeStartDate &&
      d.date <= input.asOfDate &&
      (d.dayStatus === "rough" || d.dayStatus === "feast" || d.dayStatus === "skipped"),
  ).length;

  // 近 7 天完整记餐中低置信度 AI 估算热量占比
  const totalRecentKcal = recent7Complete.reduce((sum, d) => sum + Math.max(0, d.totalKcal), 0);
  const totalRecentLowConfKcal = recent7Complete.reduce(
    (sum, d) => sum + Math.max(0, d.lowConfidenceKcal ?? 0),
    0,
  );
  const lowConfidenceKcalShare =
    totalRecentKcal > 0 ? round(totalRecentLowConfKcal / totalRecentKcal, 4) : 0;

  // 阻尼系数判定（默认 0.20；目标切换/聚餐重置 14 天内或低置信度占比 > 40% 时减半至 0.10）
  const dampingReasons: string[] = [];
  if (input.lastGoalChangeOrResetDate) {
    const daysSinceReset = daysBetween(input.lastGoalChangeOrResetDate, input.asOfDate);
    if (daysSinceReset >= 0 && daysSinceReset <= GOAL_OR_FEAST_RESET_DAMPING_DAYS) {
      dampingReasons.push(`目标切换或聚餐重置后 ${daysSinceReset} 天内（≤14天），阻尼减半防过调`);
    }
  }
  if (lowConfidenceKcalShare > LOW_CONFIDENCE_SHARE_DAMPING_THRESHOLD) {
    dampingReasons.push(
      `本周低置信度 AI 估算热量占比 ${round(lowConfidenceKcalShare * 100, 1)}%（>40%），阻尼减半`,
    );
  }
  const dampingHalved = dampingReasons.length > 0;
  const dampingLambda = dampingHalved ? HALVED_DAMPING_LAMBDA : BASE_DAMPING_LAMBDA;

  // 护栏 ① & ② 判定
  const skipReasons: TdeeSkipReason[] = [];
  if (daysTracked < COLD_START_LOCK_DAYS) {
    skipReasons.push("COLD_START_LOCK");
  }
  if (weighInsLast7d < MIN_RECENT_7D_WEIGH_INS) {
    skipReasons.push("INSUFFICIENT_WEIGHTS");
  }
  if (completeMealDaysLast7d < MIN_RECENT_7D_COMPLETE_DAYS) {
    skipReasons.push("INSUFFICIENT_COMPLETE_DAYS");
  }

  if (skipReasons.length > 0) {
    const isColdStart = skipReasons.includes("COLD_START_LOCK");
    const remainColdDays = Math.max(0, COLD_START_LOCK_DAYS - daysTracked);
    return {
      updated: false,
      status: isColdStart ? "cold_start" : "locked",
      statusNote: isColdStart
        ? `冷启动校准中（已记录 ${daysTracked}/${COLD_START_LOCK_DAYS} 天），满 14 天自动启用动态反推`
        : `本周称重 ${weighInsLast7d}/${MIN_RECENT_7D_WEIGH_INS} 天、完整记餐 ${completeMealDaysLast7d}/${MIN_RECENT_7D_COMPLETE_DAYS} 天，暂维持当前消耗估算`,
      nextAdjustLabel: isColdStart ? `${remainColdDays} 天后开启首次校准` : "达标后下周自动校准",
      daysTracked,
      minColdStartDays: COLD_START_LOCK_DAYS,
      weighInsLast7d,
      minWeighIns7d: MIN_RECENT_7D_WEIGH_INS,
      completeMealDaysLast7d,
      minCompleteDays7d: MIN_RECENT_7D_COMPLETE_DAYS,
      excludedDaysLast14d,
      lowConfidenceKcalShare,
      dampingLambda,
      dampingHalved,
      dampingReasons,
      estimatedTdeeKcal: input.currentTdeeKcal,
      previousTdeeKcal: input.currentTdeeKcal,
      observedTdeeKcal: null,
      recommendedTdeeKcal: input.currentTdeeKcal,
      weeklyDeltaKcal: 0,
      clamped: false,
      skipReason: skipReasons[0],
      skipReasons,
    };
  }

  // 14 天窗口差分反推 TDEE_obs（仅使用 dayStatus === 'complete' 的日子）
  const series = computeWeightTrendSeries(input.weights, {
    asOfDate: input.asOfDate,
    maxSpanDays: ADAPTIVE_WINDOW_DAYS + TREND_EMA_WARMUP_DAYS,
  });
  const windowStartDate = shiftDate(input.asOfDate, -ADAPTIVE_WINDOW_DAYS);
  const startPoint = series.find((p) => p.date === windowStartDate);
  const endPoint = series.find((p) => p.date === input.asOfDate);
  const completeWindowIntakes = input.dailyIntakes.filter(
    (d) => d.date >= intakeStartDate && d.date <= input.asOfDate && d.dayStatus === "complete",
  );

  if (!startPoint || !endPoint || completeWindowIntakes.length < MIN_RECENT_7D_COMPLETE_DAYS) {
    return {
      updated: false,
      status: "locked",
      statusNote: "14 天窗口起止体重数据不足，暂维持当前消耗估算",
      nextAdjustLabel: "补齐体重记录后校准",
      daysTracked,
      minColdStartDays: COLD_START_LOCK_DAYS,
      weighInsLast7d,
      minWeighIns7d: MIN_RECENT_7D_WEIGH_INS,
      completeMealDaysLast7d,
      minCompleteDays7d: MIN_RECENT_7D_COMPLETE_DAYS,
      excludedDaysLast14d,
      lowConfidenceKcalShare,
      dampingLambda,
      dampingHalved,
      dampingReasons,
      estimatedTdeeKcal: input.currentTdeeKcal,
      previousTdeeKcal: input.currentTdeeKcal,
      observedTdeeKcal: null,
      recommendedTdeeKcal: input.currentTdeeKcal,
      weeklyDeltaKcal: 0,
      clamped: false,
      skipReason: "INSUFFICIENT_WINDOW_DATA",
      skipReasons: ["INSUFFICIENT_WINDOW_DATA"],
    };
  }

  const avgIntakeKcal =
    completeWindowIntakes.reduce((sum, d) => sum + d.totalKcal, 0) / completeWindowIntakes.length;
  const deltaWeightKg = endPoint.emaWeightKg - startPoint.emaWeightKg;
  const observedTdeeKcal = round(
    avgIntakeKcal - (deltaWeightKg * BODY_TISSUE_KCAL_PER_KG) / ADAPTIVE_WINDOW_DAYS,
    0,
  );

  const rawDelta = dampingLambda * (observedTdeeKcal - input.currentTdeeKcal);
  const clampedDelta = Math.max(-maxWeeklyStepKcal, Math.min(maxWeeklyStepKcal, rawDelta));
  const weeklyDeltaKcal = round(clampedDelta, 0);
  const clamped = Math.abs(rawDelta) > maxWeeklyStepKcal;
  const recommendedTdeeKcal = round(input.currentTdeeKcal + weeklyDeltaKcal, 0);

  return {
    updated: true,
    status: "active",
    statusNote:
      weeklyDeltaKcal === 0
        ? "近 14 天趋势与当前消耗高度吻合，保持预算不变"
        : `基于近 14 天趋势平滑校准 ${weeklyDeltaKcal > 0 ? "+" : ""}${weeklyDeltaKcal} kcal/日${clamped ? `（已按安全上限 ±${maxWeeklyStepKcal} kcal 限幅）` : ""}`,
    nextAdjustLabel: "每周自动平滑更新",
    daysTracked,
    minColdStartDays: COLD_START_LOCK_DAYS,
    weighInsLast7d,
    minWeighIns7d: MIN_RECENT_7D_WEIGH_INS,
    completeMealDaysLast7d,
    minCompleteDays7d: MIN_RECENT_7D_COMPLETE_DAYS,
    excludedDaysLast14d,
    lowConfidenceKcalShare,
    dampingLambda,
    dampingHalved,
    dampingReasons,
    estimatedTdeeKcal: recommendedTdeeKcal,
    previousTdeeKcal: input.currentTdeeKcal,
    observedTdeeKcal,
    recommendedTdeeKcal,
    weeklyDeltaKcal,
    clamped,
    skipReason: null,
    skipReasons: [],
  };
}
