export function keyForDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function todayString() {
  return keyForDate(new Date());
}

export function shiftDate(date: string, days: number) {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + days);
  return keyForDate(d);
}

// ISO 周：周一起、周日止。用于 F2-01 本周已确认力训天数。
export function isoWeekStart(dateKey: string): string {
  const day = new Date(`${dateKey}T12:00:00`).getDay();
  const offset = day === 0 ? -6 : 1 - day;
  return shiftDate(dateKey, offset);
}

/**
 * ISO-8601 星期序号：1=周一 .. 7=周日（严禁混用 JS Date.getDay() 的 0..6）
 */
export function isoWeekday(dateKey: string): 1 | 2 | 3 | 4 | 5 | 6 | 7 {
  const day = new Date(`${dateKey}T12:00:00`).getDay();
  return (day === 0 ? 7 : day) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
}

const ISO_WEEKDAY_LABELS: Readonly<Record<1 | 2 | 3 | 4 | 5 | 6 | 7, string>> = {
  1: "周一",
  2: "周二",
  3: "周三",
  4: "周四",
  5: "周五",
  6: "周六",
  7: "周日",
};

export function isoWeekdayLabel(weekday: number): string {
  const clamped = Math.min(7, Math.max(1, Math.round(weekday))) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
  return ISO_WEEKDAY_LABELS[clamped];
}

/**
 * ISO-8601 周键（YYYY-Www，遵循 ISO 8601 星期四归属年规则）
 */
export function isoWeekKey(dateKey: string): string {
  const d = new Date(`${dateKey}T12:00:00Z`);
  const dayNum = d.getUTCDay() || 7; // 1..7 (Mon..Sun)
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // shift to Thursday of the same ISO week
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, "0")}`;
}

export function isoWeekDates(dateKey: string): string[] {
  const start = isoWeekStart(dateKey);
  return [0, 1, 2, 3, 4, 5, 6].map((index) => shiftDate(start, index));
}

// 滚动日历窗：[asOf-(days-1), asOf]，不含未来日。F3-01 均线与 F3-02 周报共用。
export function rollingWindowDates(asOf: string, days = 7): string[] {
  const start = shiftDate(asOf, 1 - days);
  return Array.from({ length: days }, (_, index) => shiftDate(start, index));
}
