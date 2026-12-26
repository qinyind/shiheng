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
