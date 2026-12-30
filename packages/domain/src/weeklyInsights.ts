import type {
  DateKey,
  DayStatus,
  Goal,
  HiddenPattern,
  PatternAnalysis,
  ScheduleEventType,
  WeeklyAdherence,
  WeeklyAdherenceDay,
  WeeklyAdherenceDayStatus,
  WeeklyInsightsResponse,
} from "./contracts.ts";
import { isoWeekDates, isoWeekday, isoWeekKey, shiftDate } from "./dates.ts";
import { round } from "./numbers.ts";
import {
  ADAPTIVE_WINDOW_DAYS,
  computeWeightTrendSeries,
  LOW_CONFIDENCE_SHARE_DAMPING_THRESHOLD,
} from "./tdee.ts";
import type { RawWeightSample } from "./tdee.ts";

/**
 * 跨周隐形漏洞交叉归因与低压力周弹性达标引擎（100% 确定性统计计算）
 *
 * 权威与行为科学依据：
 * 1. 弹性达标（默认 5/7 天绿灯，热量 ±12%，蛋白 ≥85%，聚餐日中性不扣分）：
 *    长期体重管理研究（Westenhoefer et al., 2013; Teixeira et al., 2015）证实，柔性控制
 *    （Flexible Restraint）相比刚性全勤/连胜断链惩罚显著降低复胖与放弃率。
 * 2. 14 天最小样本门控（MIN_PATTERN_ANALYSIS_DAYS = 14）：
 *    与 tdee.ts 冷启动锁（COLD_START_LOCK_DAYS = 14）同源，需至少覆盖两个完整工作日/周末周期，
 *    不足 14 天严禁编造行为规律，优雅返回 `status: "insufficient_data"` 与剩余解锁天数。
 * 3. 单餐亮氨酸与饱腹阈值（LOW_LUNCH_PROTEIN_THRESHOLD_G = 25g）：
 *    Schoenfeld & Aragon (2018), JISSN 15:10 指出单餐 ~0.4 g/kg（约 25-30g）优质蛋白有助于
 *    维持肌肉蛋白合成与餐后饱腹感；午饭低于 25g 蛋白易诱发晚间代偿性加餐超标。
 * 4. 减脂安全降速（FAST_LOSS_RATE_PCT_BW_PER_WEEK = 1.0% BW/周）：
 *    Garthe et al. (2011) Int J Sport Nutr Exerc Metab 21:97-104 与 Helms et al. (2014) JISSN 11:20：
 *    周降速超过体重 1.0%/周将明显增加瘦体重流失风险；14 天 EMA 变化 ≤ ±0.15 kg 提示平台期核查。
 */

/** 默认周弹性达标绿灯天数门槛（5/7 天，可配置） */
export const DEFAULT_WEEKLY_TARGET_DAYS = 5;
/** 默认绿灯日热量允许误差（±12%，覆盖标签与称量自然误差） */
export const DEFAULT_ADHERENCE_KCAL_TOLERANCE_PCT = 12;
/** 默认绿灯日蛋白最低达成率（≥85%） */
export const DEFAULT_ADHERENCE_PROTEIN_MIN_PCT = 85;

/** 跨周规律归因硬门槛：至少累计 14 天有效饮食记录，不足不瞎编 */
export const MIN_PATTERN_ANALYSIS_DAYS = 14;
/** 跨周规律回顾最大统计窗（近 28 天 = 4 个完整周） */
export const PATTERN_LOOKBACK_DAYS = 28;

/** 漏洞 1（周末溢出）：周一至周四日均缺口门槛与周五–周日抵消比例门槛 */
export const WEEKEND_SPILLOVER_MIN_WEEKDAY_DEFICIT_KCAL = 80;
export const WEEKEND_SPILLOVER_MIN_WEEKLY_SURPLUS_KCAL = 250;
export const WEEKEND_SPILLOVER_OFFSET_RATIO = 0.6;

/** 漏洞 2（午饭低蛋白诱发晚间超标）：阈值与最小分组样本数 */
export const LOW_LUNCH_PROTEIN_THRESHOLD_G = 25;
export const MIN_LUNCH_GROUP_SAMPLE_DAYS = 3;
export const EVENING_OVERAGE_PROB_DIFF_PCT = 25;
/** 晚餐+加餐占全天目标超 48%（常规为 37%-44%）即视作晚间偏重/超标 */
export const EVENING_KCAL_SHARE_OVERAGE_THRESHOLD = 0.48;

/** 漏洞 3（低置信度外食盲估偏高）：直接复用 tdee.ts 的 40% 阻尼阈值 */
export const HIGH_LOW_CONFIDENCE_SHARE_THRESHOLD = LOW_CONFIDENCE_SHARE_DAMPING_THRESHOLD;

/** 漏洞 4（减脂速度偏快 / 停滞）：Garthe 2011 / Helms 2014 1.0% BW/周红线 */
export const FAST_LOSS_RATE_PCT_BW_PER_WEEK = 1.0;
export const WEIGHT_PLATEAU_14D_MAX_ABS_DELTA_KG = 0.15;
export const MIN_WEIGH_INS_FOR_PACE_PATTERN = 4;

export interface WeeklyAdherenceDayInput {
  date: DateKey;
  consumedKcal: number;
  targetKcal: number;
  proteinG: number;
  targetProteinG: number;
  dayStatus?: DayStatus;
  eventType?: ScheduleEventType;
  hasMeals?: boolean;
}

export interface ComputeWeeklyAdherenceInput {
  weekStartDate: DateKey;
  asOfDate?: DateKey;
  days: readonly WeeklyAdherenceDayInput[];
  /** 可配置弹性达标天数（默认 5/7 天） */
  targetDays?: number;
  /** 可配置热量误差容忍度百分点（默认 ±12%） */
  kcalTolerancePct?: number;
  /** 可配置蛋白最低达成率百分点（默认 ≥85%） */
  proteinMinPct?: number;
}

/**
 * 周弹性达标计算（默认 5/7 天绿灯，聚餐翻篇日中性不扣分，绝无连胜断链惩罚）
 */
export function computeWeeklyAdherence(input: ComputeWeeklyAdherenceInput): WeeklyAdherence {
  const weekDates = isoWeekDates(input.weekStartDate);
  const targetDays = Math.min(
    7,
    Math.max(1, Math.round(input.targetDays ?? DEFAULT_WEEKLY_TARGET_DAYS)),
  );
  const kcalTolerancePct =
    input.kcalTolerancePct !== undefined && input.kcalTolerancePct > 0
      ? input.kcalTolerancePct
      : DEFAULT_ADHERENCE_KCAL_TOLERANCE_PCT;
  const proteinMinPct =
    input.proteinMinPct !== undefined && input.proteinMinPct > 0
      ? input.proteinMinPct
      : DEFAULT_ADHERENCE_PROTEIN_MIN_PCT;

  const byDate = new Map<DateKey, WeeklyAdherenceDayInput>();
  for (const d of input.days) {
    byDate.set(d.date, d);
  }

  let greenDays = 0;
  let feastDays = 0;
  let loggedDays = 0;

  const days: WeeklyAdherenceDay[] = weekDates.map((date) => {
    const weekday = isoWeekday(date);
    const rec = byDate.get(date);
    const consumedKcal = rec ? Math.max(0, round(rec.consumedKcal, 0)) : 0;
    const targetKcal = rec ? Math.max(0, round(rec.targetKcal, 0)) : 0;
    const proteinG = rec ? Math.max(0, round(rec.proteinG, 1)) : 0;
    const targetProteinG = rec ? Math.max(0, round(rec.targetProteinG, 1)) : 0;
    const hasLoggedFood = rec ? (rec.hasMeals ?? rec.consumedKcal > 0) : false;

    let status: WeeklyAdherenceDayStatus;
    if (input.asOfDate && date > input.asOfDate && !hasLoggedFood && rec?.dayStatus !== "feast") {
      status = "upcoming";
    } else if (rec && (rec.dayStatus === "feast" || rec.eventType === "feast")) {
      status = "feast";
      feastDays++;
      if (hasLoggedFood || rec.dayStatus === "feast") {
        loggedDays++;
      }
    } else if (!rec || rec.dayStatus === "skipped" || !hasLoggedFood) {
      status = "unlogged";
    } else {
      loggedDays++;
      const kcalErrPct =
        targetKcal > 0 ? (Math.abs(consumedKcal - targetKcal) / targetKcal) * 100 : 100;
      const proteinPct = targetProteinG > 0 ? (proteinG / targetProteinG) * 100 : 100;
      if (kcalErrPct <= kcalTolerancePct && proteinPct >= proteinMinPct) {
        status = "green";
        greenDays++;
      } else {
        status = "missed";
      }
    }

    return {
      date,
      weekday,
      status,
      consumedKcal,
      targetKcal,
      proteinG,
      targetProteinG,
    };
  });

  // 聚餐日中性处理：不扣分、不强迫本周额外多补绿灯天数
  const effectiveTarget = Math.min(targetDays, Math.max(1, 7 - feastDays));
  const achieved = loggedDays > 0 && greenDays >= effectiveTarget;

  let headline: string;
  if (loggedDays === 0) {
    headline = `本周尚未记录饮食，达标 ${targetDays}/7 天即算全绿节奏`;
  } else if (achieved) {
    headline =
      feastDays > 0
        ? `本周达标 ${greenDays}/7 天 · 达标即全绿（含 ${feastDays} 天聚餐柔和翻篇）`
        : `本周达标 ${greenDays}/7 天 · 达标即全绿，节奏非常稳`;
  } else if (feastDays > 0) {
    headline = `本周已绿灯 ${greenDays}/${effectiveTarget} 天（${feastDays} 天聚餐中性翻篇，不扣分）`;
  } else {
    headline = `本周已绿灯 ${greenDays}/${targetDays} 天（弹性达标，不追求完美全勤）`;
  }

  return {
    targetDays,
    totalDays: 7,
    greenDays,
    feastDays,
    loggedDays,
    achieved,
    headline,
    days,
  };
}

export interface DailyInsightLog {
  date: DateKey;
  consumedKcal: number;
  targetKcal: number;
  proteinG: number;
  targetProteinG: number;
  dayStatus: DayStatus;
  eventType?: ScheduleEventType;
  /** 当日低置信度 AI 估算热量（kcal） */
  lowConfidenceKcal?: number;
  /** 午餐蛋白质摄入（g），用于跨餐次因果检测 */
  lunchProteinG?: number | null;
  /** 晚餐热量（kcal） */
  dinnerKcal?: number | null;
  /** 加餐热量（kcal） */
  snackKcal?: number | null;
}

export interface DetectHiddenPatternsInput {
  asOfDate: DateKey;
  dailyLogs: readonly DailyInsightLog[];
  weights?: readonly RawWeightSample[];
  goal?: Goal;
  minRequiredDays?: number;
}

/**
 * 确定性跨周隐形漏洞交叉归因引擎：
 * - 强制 ≥ 14 天有效记录才启用检测，不足优雅返回 `status: "insufficient_data"` 与剩余天数，绝不瞎编；
 * - 数据充足时用纯统计规则检测 4 类真实死穴（5 种 code）：
 *   1. weekend_spillover：周一至周四缺口被周五–周日累计溢出抹平（抵消 ≥60%）；
 *   2. low_protein_lunch_evening_overage：午饭蛋白 <25g 日 vs ≥25g 日晚间超标条件概率差 ≥25%（每组 ≥3 天）；
 *   3. high_low_confidence_share：近 14 天低置信度 AI 估算热量占比 >40%；
 *   4. fast_loss_rate / weight_pace_plateau：基于 20 日 EMA 14 天趋势（>1.0% BW/周提醒保肌；连续 14 天持平提示核查）。
 */
export function detectHiddenPatterns(input: DetectHiddenPatternsInput): PatternAnalysis {
  const minRequiredDays = Math.max(
    1,
    Math.round(input.minRequiredDays ?? MIN_PATTERN_ANALYSIS_DAYS),
  );

  // 去重并过滤截至 asOfDate 的有效记餐日
  const byDate = new Map<DateKey, DailyInsightLog>();
  for (const log of input.dailyLogs) {
    if (log.date > input.asOfDate) continue;
    if (log.dayStatus === "skipped" || log.consumedKcal <= 0) continue;
    byDate.set(log.date, log);
  }

  const allValidLogs = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const daysTracked = allValidLogs.length;

  // 硬门控：不足 14 天严禁编造规律
  if (daysTracked < minRequiredDays) {
    return {
      status: "insufficient_data",
      daysTracked,
      minRequiredDays,
      daysRemaining: minRequiredDays - daysTracked,
      patterns: [],
    };
  }

  const patterns: HiddenPattern[] = [];
  const lookbackStart = shiftDate(input.asOfDate, -(PATTERN_LOOKBACK_DAYS - 1));
  const recentWindowLogs = allValidLogs.filter((d) => d.date >= lookbackStart);

  // -------------------------------------------------------------------------
  // 漏洞 1：周末溢出抹平工作日缺口（Mon-Thu 日均缺口 vs Fri-Sun 累计溢出）
  // -------------------------------------------------------------------------
  const monThu = recentWindowLogs.filter((d) => {
    const wd = isoWeekday(d.date);
    return wd >= 1 && wd <= 4 && d.targetKcal > 0;
  });
  const friSun = recentWindowLogs.filter((d) => {
    const wd = isoWeekday(d.date);
    return wd >= 5 && wd <= 7 && d.targetKcal > 0;
  });

  if (monThu.length >= 4 && friSun.length >= 2) {
    const avgWeekdayDeficitKcal =
      monThu.reduce((sum, d) => sum + (d.targetKcal - d.consumedKcal), 0) / monThu.length;
    const avgWeekendSurplusPerDay =
      friSun.reduce((sum, d) => sum + Math.max(0, d.consumedKcal - d.targetKcal), 0) /
      friSun.length;
    const weeklyMonThuDeficitKcal = avgWeekdayDeficitKcal * 4;
    const weeklyFriSunSurplusKcal = avgWeekendSurplusPerDay * 3;

    if (
      avgWeekdayDeficitKcal >= WEEKEND_SPILLOVER_MIN_WEEKDAY_DEFICIT_KCAL &&
      weeklyFriSunSurplusKcal >= WEEKEND_SPILLOVER_MIN_WEEKLY_SURPLUS_KCAL &&
      weeklyMonThuDeficitKcal > 0
    ) {
      const offsetRatio = weeklyFriSunSurplusKcal / weeklyMonThuDeficitKcal;
      if (offsetRatio >= WEEKEND_SPILLOVER_OFFSET_RATIO) {
        const offsetPct = round(offsetRatio * 100, 0);
        patterns.push({
          code: "weekend_spillover",
          severity: offsetRatio >= 0.85 ? "warning" : "info",
          title: "周末溢出正在抵消工作日缺口",
          detail: `近几周周一至周四日均保持约 ${round(avgWeekdayDeficitKcal, 0)} kcal 缺口，但周五晚至周日周均多出约 ${round(weeklyFriSunSurplusKcal, 0)} kcal，抹平了约 ${offsetPct}% 的工作日努力。`,
          suggestion: "聚餐或周末前可在「周计划」开启提前蓄水，给晚宴留出可控预算而不是白天硬扛。",
          metrics: {
            weekdayAvgDeficitKcal: round(avgWeekdayDeficitKcal, 0),
            weekendWeeklySurplusKcal: round(weeklyFriSunSurplusKcal, 0),
            offsetPct,
          },
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // 漏洞 2：午饭低蛋白诱发晚间加餐超标（<25g vs ≥25g，要求每组样本量 ≥3 天）
  // -------------------------------------------------------------------------
  const lunchEligible = recentWindowLogs.filter(
    (d) =>
      d.dayStatus !== "feast" &&
      d.eventType !== "feast" &&
      d.targetKcal > 0 &&
      d.lunchProteinG !== undefined &&
      d.lunchProteinG !== null &&
      Number.isFinite(d.lunchProteinG) &&
      ((d.dinnerKcal !== undefined && d.dinnerKcal !== null) ||
        (d.snackKcal !== undefined && d.snackKcal !== null)),
  );

  const lowLunchDays = lunchEligible.filter(
    (d) => (d.lunchProteinG as number) < LOW_LUNCH_PROTEIN_THRESHOLD_G,
  );
  const okLunchDays = lunchEligible.filter(
    (d) => (d.lunchProteinG as number) >= LOW_LUNCH_PROTEIN_THRESHOLD_G,
  );

  if (
    lowLunchDays.length >= MIN_LUNCH_GROUP_SAMPLE_DAYS &&
    okLunchDays.length >= MIN_LUNCH_GROUP_SAMPLE_DAYS
  ) {
    const isEveningOverage = (d: DailyInsightLog): boolean => {
      const eveningKcal = Math.max(0, d.dinnerKcal ?? 0) + Math.max(0, d.snackKcal ?? 0);
      return (
        eveningKcal > d.targetKcal * EVENING_KCAL_SHARE_OVERAGE_THRESHOLD ||
        (d.consumedKcal > d.targetKcal * 1.08 && eveningKcal > d.targetKcal * 0.42)
      );
    };

    const lowOverCount = lowLunchDays.filter(isEveningOverage).length;
    const okOverCount = okLunchDays.filter(isEveningOverage).length;
    const lowRate = lowOverCount / lowLunchDays.length;
    const okRate = okOverCount / okLunchDays.length;
    const probDiffPct = round((lowRate - okRate) * 100, 1);

    if (probDiffPct >= EVENING_OVERAGE_PROB_DIFF_PCT && lowRate >= 0.5) {
      const lowPct = round(lowRate * 100, 0);
      const okPct = round(okRate * 100, 0);
      patterns.push({
        code: "low_protein_lunch_evening_overage",
        severity: "warning",
        title: "午饭蛋白偏低时，晚间更容易超标",
        detail: `午餐蛋白低于 ${LOW_LUNCH_PROTEIN_THRESHOLD_G}g 的 ${lowLunchDays.length} 天里，有 ${lowPct}% 出现晚餐或加餐偏高；而午餐吃足 ≥${LOW_LUNCH_PROTEIN_THRESHOLD_G}g 蛋白的 ${okLunchDays.length} 天里仅 ${okPct}% 超标。`,
        suggestion:
          "工作日午饭优先保证至少 1 份掌心大小瘦肉/鸡胸/豆腐或加 2 颗卤蛋，稳住下午与晚间饱腹感。",
        metrics: {
          lowLunchDays: lowLunchDays.length,
          lowLunchOveragePct: lowPct,
          adequateLunchDays: okLunchDays.length,
          adequateLunchOveragePct: okPct,
          probabilityDiffPct: probDiffPct,
        },
      });
    }
  }

  // -------------------------------------------------------------------------
  // 漏洞 3：近 14 天低置信度外食盲估偏高（占比 > 40%）
  // -------------------------------------------------------------------------
  const last14Start = shiftDate(input.asOfDate, -(ADAPTIVE_WINDOW_DAYS - 1));
  const last14Logs = allValidLogs.filter((d) => d.date >= last14Start);
  const total14Kcal = last14Logs.reduce((sum, d) => sum + Math.max(0, d.consumedKcal), 0);
  const lowConf14Kcal = last14Logs.reduce(
    (sum, d) => sum + Math.max(0, d.lowConfidenceKcal ?? 0),
    0,
  );
  const lowConfShare = total14Kcal > 0 ? lowConf14Kcal / total14Kcal : 0;

  if (lowConfShare > HIGH_LOW_CONFIDENCE_SHARE_THRESHOLD) {
    const sharePct = round(lowConfShare * 100, 1);
    patterns.push({
      code: "high_low_confidence_share",
      severity: "info",
      title: "外食盲估热量占比较高",
      detail: `近 14 天有 ${sharePct}% 的记录热量来自低置信度 AI 盲估（超过 40% 阈值），可能放大实际热量误差并拖慢动态代谢校准。`,
      suggestion: "常去的外食门店可在「附近找店」沉淀一次实测菜品，后续一键复点既省事又更准。",
      metrics: {
        lowConfidenceSharePct: sharePct,
        windowDays: last14Logs.length,
      },
    });
  }

  // -------------------------------------------------------------------------
  // 漏洞 4：基于 20 日 EMA 周降速判定减脂过快（>1.0% BW/周）或连续 14 天停滞
  // -------------------------------------------------------------------------
  const weights = (input.weights ?? []).filter(
    (w) => w.date <= input.asOfDate && Number.isFinite(w.weightKg),
  );
  const recentWeighInDates = new Set(
    weights
      .filter((w) => w.date >= shiftDate(input.asOfDate, -ADAPTIVE_WINDOW_DAYS))
      .map((w) => w.date),
  );

  if (recentWeighInDates.size >= MIN_WEIGH_INS_FOR_PACE_PATTERN) {
    const series = computeWeightTrendSeries(weights, { asOfDate: input.asOfDate });
    const startPoint = series.find(
      (p) => p.date === shiftDate(input.asOfDate, -ADAPTIVE_WINDOW_DAYS),
    );
    const endPoint = series.find((p) => p.date === input.asOfDate);

    if (startPoint && endPoint && startPoint.emaWeightKg > 0) {
      const delta14dKg = round(endPoint.emaWeightKg - startPoint.emaWeightKg, 2);
      const weeklyLossKg = round(-delta14dKg / 2, 2);
      const weeklyLossPctBw = round((weeklyLossKg / startPoint.emaWeightKg) * 100, 2);
      const goal = input.goal ?? "cut";

      if (goal === "cut" && weeklyLossPctBw > FAST_LOSS_RATE_PCT_BW_PER_WEEK) {
        patterns.push({
          code: "fast_loss_rate",
          severity: "warning",
          title: "近期减脂速度偏快，注意保护肌肉",
          detail: `近 14 天 20 日趋势体重下降 ${Math.abs(delta14dKg)} kg（约每周 ${weeklyLossPctBw}% 体重，超过 1.0%/周建议上限），过快掉重容易增加瘦体重流失风险。`,
          suggestion:
            "可核对是否日常吃得比目标更少，优先确保蛋白每天 ≥1.8 g/kg，必要时适当回升 100–150 kcal 碳水。",
          metrics: {
            delta14dKg,
            weeklyLossPctBw,
            startEmaKg: startPoint.emaWeightKg,
            endEmaKg: endPoint.emaWeightKg,
          },
        });
      } else if (
        goal === "cut" &&
        Math.abs(delta14dKg) <= WEIGHT_PLATEAU_14D_MAX_ABS_DELTA_KG &&
        weeklyLossPctBw < 0.15
      ) {
        patterns.push({
          code: "weight_plateau",
          severity: "info",
          title: "趋势体重已连续 14 天基本持平",
          detail: `近 14 天 20 日趋势体重变化仅 ${delta14dKg >= 0 ? "+" : ""}${delta14dKg} kg（${startPoint.emaWeightKg} → ${endPoint.emaWeightKg} kg），进入温和平台期。`,
          suggestion:
            "先温和排查烹调油、坚果酱料或零星加餐漏记，也可等待下一次动态 TDEE 自动微调，不必急于大幅节食。",
          metrics: {
            delta14dKg,
            weeklyLossPctBw,
            startEmaKg: startPoint.emaWeightKg,
            endEmaKg: endPoint.emaWeightKg,
          },
        });
      }
    }
  }

  return {
    status: "ready",
    daysTracked,
    minRequiredDays,
    daysRemaining: 0,
    patterns,
  };
}

export interface BuildWeeklyInsightsInput {
  date: DateKey;
  weekDays: readonly WeeklyAdherenceDayInput[];
  dailyLogs: readonly DailyInsightLog[];
  weights?: readonly RawWeightSample[];
  goal?: Goal;
  dismissed?: boolean;
  targetDays?: number;
  kcalTolerancePct?: number;
  proteinMinPct?: number;
  minRequiredDays?: number;
}

/**
 * 组合生成低压力周轻复盘完整响应（对齐 WeeklyInsightsResponseSchema）
 */
export function buildWeeklyInsights(input: BuildWeeklyInsightsInput): WeeklyInsightsResponse {
  const weekDates = isoWeekDates(input.date);
  const weekStartDate = weekDates[0];
  const weekEndDate = weekDates[6];
  const weekKey = isoWeekKey(input.date);

  const adherence = computeWeeklyAdherence({
    weekStartDate,
    asOfDate: input.date,
    days: input.weekDays,
    targetDays: input.targetDays,
    kcalTolerancePct: input.kcalTolerancePct,
    proteinMinPct: input.proteinMinPct,
  });

  const patternAnalysis = detectHiddenPatterns({
    asOfDate: input.date,
    dailyLogs: input.dailyLogs,
    weights: input.weights,
    goal: input.goal,
    minRequiredDays: input.minRequiredDays,
  });

  const summaryLines: string[] = [adherence.headline];
  if (patternAnalysis.status === "insufficient_data") {
    summaryLines.push(
      `已累计 ${patternAnalysis.daysTracked}/${patternAnalysis.minRequiredDays} 天有效记录，满两周自动开启跨周习惯洞察。`,
    );
  } else if (patternAnalysis.patterns.length === 0) {
    summaryLines.push("近两周节奏稳定，未发现明显周末溢出、午餐低蛋白或盲估偏差等隐形漏洞。");
  } else {
    for (const p of patternAnalysis.patterns.slice(0, 2)) {
      summaryLines.push(`${p.title}：${p.suggestion}`);
    }
  }

  return {
    weekKey,
    weekStartDate,
    weekEndDate,
    dismissed: Boolean(input.dismissed),
    adherence,
    patternAnalysis,
    summaryLines,
  };
}
