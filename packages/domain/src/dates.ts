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

export function isoWeekDates(dateKey: string): string[] {
  const start = isoWeekStart(dateKey);
  return [0, 1, 2, 3, 4, 5, 6].map((index) => shiftDate(start, index));
}

// 滚动日历窗：[asOf-(days-1), asOf]，不含未来日。F3-01 均线与 F3-02 周报共用。
export function rollingWindowDates(asOf: string, days = 7): string[] {
  const start = shiftDate(asOf, 1 - days);
  return Array.from({ length: days }, (_, index) => shiftDate(start, index));
}
