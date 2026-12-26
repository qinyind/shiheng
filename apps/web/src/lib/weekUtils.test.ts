import { describe, expect, it } from "vitest";
import {
  formatDistanceLabel,
  getChineseWeekdayShort,
  getWeekDates,
  getWeekStartIsoDate,
  previewSafePreFeastBuffer,
} from "./weekUtils";

describe("weekUtils", () => {
  it("computes Monday-based week start and 7-day range", () => {
    // 2026-12-27 is Sunday -> Monday is 2026-12-21
    const start = getWeekStartIsoDate("2026-12-27");
    expect(start).toBe("2026-12-21");
    const dates = getWeekDates(start);
    expect(dates).toHaveLength(7);
    expect(dates[0]).toBe("2026-12-21");
    expect(dates[6]).toBe("2026-12-27");
    expect(getChineseWeekdayShort(dates[0])).toBe("一");
    expect(getChineseWeekdayShort(dates[6])).toBe("日");
  });

  it("caps pre-feast buffer safely at min(target*18%, 350, target-minKcal)", () => {
    const res = previewSafePreFeastBuffer({
      targetKcal: 2240,
      minKcal: 1700,
      requestedBufferKcal: 600,
    });
    expect(res.cappedBufferKcal).toBe(350);
    expect(res.wasCapped).toBe(true);
    expect(res.notice).toContain("350 kcal");
    expect(res.breakfastTargetKcal + res.lunchTargetKcal + res.dinnerFeastBudgetKcal).toBeGreaterThanOrEqual(
      2200
    );
  });

  it("formats meters and kilometers cleanly", () => {
    expect(formatDistanceLabel(320)).toBe("320m");
    expect(formatDistanceLabel(1450)).toBe("1.5km");
    expect(formatDistanceLabel(null)).toBe("附近");
  });
});
