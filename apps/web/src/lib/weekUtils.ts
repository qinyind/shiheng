/**
 * 周计划日期与地理距离展示辅助
 */

const WEEKDAY_CN = ["日", "一", "二", "三", "四", "五", "六"] as const;

export function parseIsoDateLocal(isoDate: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

export function formatLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * 返回所在自然周（周一为第一天）的周一 ISO 日期。
 */
export function getWeekStartIsoDate(isoDate: string): string {
  const dt = parseIsoDateLocal(isoDate);
  const dow = dt.getDay(); // 0=Sun..6=Sat
  const offset = dow === 0 ? -6 : 1 - dow;
  dt.setDate(dt.getDate() + offset);
  return formatLocalIsoDate(dt);
}

export function getWeekDates(weekStartIso: string): string[] {
  const start = parseIsoDateLocal(weekStartIso);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return formatLocalIsoDate(d);
  });
}

export function getChineseWeekdayShort(isoDate: string): string {
  const dt = parseIsoDateLocal(isoDate);
  return WEEKDAY_CN[dt.getDay()] ?? "一";
}

export function getChineseWeekdayLabel(isoDate: string): string {
  return `周${getChineseWeekdayShort(isoDate)}`;
}

export function getDayOfMonth(isoDate: string): string {
  const parts = isoDate.split("-");
  return parts.length === 3 ? String(Number(parts[2])) : isoDate;
}

export function formatDistanceLabel(distanceM: number | null | undefined): string {
  if (typeof distanceM !== "number" || !Number.isFinite(distanceM) || distanceM < 0) {
    return "附近";
  }
  if (distanceM < 1000) {
    return `${Math.round(distanceM)}m`;
  }
  return `${(Math.round(distanceM / 100) / 10).toFixed(1)}km`;
}

/**
 * 计算聚餐提前蓄水的安全预留上限预览（严格对齐 IOC 2023 REDs 领域护栏）
 * 单日蓄水扣减封顶 <= min(target * 18%, 350 kcal) 且不击穿生理安全底线 minKcal。
 */
export function previewSafePreFeastBuffer(input: {
  targetKcal: number;
  minKcal: number;
  requestedBufferKcal: number;
}): {
  cappedBufferKcal: number;
  wasCapped: boolean;
  breakfastTargetKcal: number;
  lunchTargetKcal: number;
  dinnerFeastBudgetKcal: number;
  notice: string | null;
} {
  const maxByPct = Math.round(input.targetKcal * 0.18);
  const maxByFloor = Math.max(0, input.targetKcal - input.minKcal);
  const safeMaxSingleDay = Math.min(maxByPct, 350, maxByFloor);
  const requested = Math.max(0, Math.round(input.requestedBufferKcal));
  const cappedBufferKcal = Math.min(requested, safeMaxSingleDay);
  const wasCapped = requested > cappedBufferKcal;

  // 常规早 25% / 午 35% / 晚 40% 分配，蓄水按早 40% + 午 60% 温和扣减至晚间聚餐
  const breakfastBase = Math.round(input.targetKcal * 0.25);
  const lunchBase = Math.round(input.targetKcal * 0.35);

  const breakfastTrim = Math.round(cappedBufferKcal * 0.4);
  const lunchTrim = cappedBufferKcal - breakfastTrim;

  const breakfastTargetKcal = Math.max(260, breakfastBase - breakfastTrim);
  const lunchTargetKcal = Math.max(360, lunchBase - lunchTrim);
  const dinnerFeastBudgetKcal = Math.max(0, input.targetKcal - breakfastTargetKcal - lunchTargetKcal);

  const notice = wasCapped
    ? `为守住安全热量底线（≥ ${input.minKcal} kcal），当日提前预留已温和封顶为 ${cappedBufferKcal} kcal，避免空腹蓄水。`
    : null;

  return {
    cappedBufferKcal,
    wasCapped,
    breakfastTargetKcal,
    lunchTargetKcal,
    dinnerFeastBudgetKcal,
    notice,
  };
}

/**
 * 确定性判断自然语言/语音转写是否属于「制定或调整周计划/排班」意图，
 * 与服务端 assistant.mjs 保持一致，避免把「午饭吃了鸡胸肉」「周五聚餐吃了火锅」误判为排班。
 */
export function isWeeklyPlanIntent(rawText: string): boolean {
  const text = String(rawText || "").trim();
  if (!text) return false;
  if (
    /(周计划|本周计划|这周计划|下周计划|排班|制定.{0,6}计划|安排.{0,6}(?:计划|排班|训练)|一周[二三四五六七2-7]练|聚餐报备|聚餐蓄水|挪到周|挪到星期|改到周|改到星期|调到周|调到星期)/.test(
      text
    )
  ) {
    return true;
  }
  const hasWeekRef =
    /(周[一二三四五六日天]|星期[一二三四五六日天]|礼拜[一二三四五六日天]|一三五|二四六|这周|本周|下周|一周[二三四五六七2-7]练)/.test(
      text
    );
  const hasScheduleKind =
    /(力训|练铁|力量训练|训练日|休息日|出差|外勤|聚餐|蓄水|预留|计划|排班)/.test(text);
  const looksLikePastMealLog =
    /(吃了|喝了|早饭|早餐|午饭|午餐|晚饭|晚餐|加餐|克|g\b|斤|碗|个)/.test(text) &&
    !/(排班|计划|报备|蓄水|预留|力训|练铁|训练日|休息日|出差)/.test(text);
  return hasWeekRef && hasScheduleKind && !looksLikePastMealLog;
}
