import { describe, expect, it } from "vitest";
import {
  formatDistanceLabel,
  getChineseWeekdayShort,
  getWeekDates,
  getWeekStartIsoDate,
  isWeeklyPlanIntent,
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
    expect(
      res.breakfastTargetKcal + res.lunchTargetKcal + res.dinnerFeastBudgetKcal,
    ).toBeGreaterThanOrEqual(2200);
  });

  it("formats meters and kilometers cleanly", () => {
    expect(formatDistanceLabel(320)).toBe("320m");
    expect(formatDistanceLabel(1450)).toBe("1.5km");
    expect(formatDistanceLabel(null)).toBe("附近");
  });

  it("distinguishes weekly planning intent from normal meal logging", () => {
    expect(isWeeklyPlanIntent("帮我制定这周计划")).toBe(true);
    expect(isWeeklyPlanIntent("这周一三五练铁，周五晚上聚餐")).toBe(true);
    expect(isWeeklyPlanIntent("周三出差挪到周四，周五聚餐留600大卡")).toBe(true);
    expect(isWeeklyPlanIntent("一周四练怎么排")).toBe(true);
    expect(isWeeklyPlanIntent("午饭吃了180克鸡胸肉和米饭")).toBe(false);
    expect(isWeeklyPlanIntent("周五聚餐吃了火锅和毛肚")).toBe(false);
    expect(isWeeklyPlanIntent("把米饭改成120克")).toBe(false);
  });
});
