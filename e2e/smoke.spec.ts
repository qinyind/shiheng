import { expect, test } from "@playwright/test";

test.describe("Meal Meter v2 Web PWA Smoke", () => {
  test("navigates core screens in demo mode with zero runtime errors or horizontal overflow", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "食衡" })).toBeVisible();
    await expect(page.getByPlaceholder(/服务器|URL/i)).toHaveCount(0);

    // Enter demo preview
    await page.getByRole("button", { name: "演示数据快速预览" }).click();
    await expect(page.getByRole("heading", { name: "今天" })).toBeVisible();

    // Check 3-tab bottom bar & toggle training/rest day
    await expect(page.getByRole("button", { name: "今日" })).toBeVisible();
    await expect(page.getByRole("button", { name: "助手" })).toBeVisible();
    await expect(page.getByRole("button", { name: "趋势" })).toBeVisible();

    const dayToggle = page.getByRole("button", { name: "切换力训日或休息日" });
    await expect(dayToggle).toContainText("力训日");
    await dayToggle.click();
    await expect(dayToggle).toContainText("休息日");

    // Check Assistant page
    await page.getByRole("button", { name: "助手" }).click();
    await expect(page.getByRole("heading", { name: "助手" })).toBeVisible();
    await page.getByRole("button", { name: "过水" }).click();
    await expect(page.getByTestId("oil-note")).toContainText("已过水去油");

    // Return to Today -> QuickLogSheet -> Recovery
    await page.getByRole("button", { name: "返回今日" }).click();
    await expect(page.getByRole("heading", { name: "今天" })).toBeVisible();
    await page.getByRole("button", { name: "记一笔" }).click();
    await page.getByText("聚餐吃超了？去恢复").click();
    await expect(page.getByRole("heading", { name: "聚餐恢复" })).toBeVisible();
    await expect(page.getByRole("radio")).toHaveCount(3);

    // Return to Today -> Trend -> Profile
    await page.getByRole("button", { name: "返回今日" }).click();
    await page.getByRole("button", { name: "趋势" }).click();
    await expect(page.getByRole("heading", { name: "趋势" })).toBeVisible();
    await expect(page.getByRole("img", { name: "20日平滑趋势体重曲线" })).toBeVisible();

    await page.getByRole("button", { name: "个人主页" }).click();
    await expect(page.getByRole("heading", { name: "我的" })).toBeVisible();
    await expect(page.getByText("安全与数据")).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });

  test("navigates Phase 2 weekly plan, nearby places, and weekly insights in demo mode cleanly", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
    });

    const assertNoOverflowOrForbiddenCopy = async () => {
      const check = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        text: document.body.textContent ?? "",
      }));
      expect(check.overflow).toBeLessThanOrEqual(0);
      expect(check.text).not.toContain("副驾驶");
      expect(check.text).not.toContain("邀请码");
    };

    await page.goto("/");
    await page.getByRole("button", { name: "演示数据快速预览" }).click();
    await expect(page.getByRole("heading", { name: "今天" })).toBeVisible();

    // 1. /plan weekly schedule + pre-feast IOC cap + AI recipe & grocery checklist
    await page.getByRole("button", { name: "周计划" }).click();
    await expect(page.getByRole("heading", { name: "周计划" })).toBeVisible();
    const dayOptions = page.getByRole("option");
    await expect(dayOptions).toHaveCount(7);
    await dayOptions.nth(4).click();
    await expect(page.getByText(/实际预留 350 kcal/)).toBeVisible();
    await assertNoOverflowOrForbiddenCopy();

    await page.getByRole("tab", { name: "食谱与采买" }).click();
    await page.getByRole("button", { name: "生成本周食谱" }).click();
    await expect(page.getByRole("heading", { name: "采买清单" })).toBeVisible();
    await page.getByRole("button", { name: "保存本周食谱与清单" }).click();
    await expect(page.getByText("已保存", { exact: true })).toBeVisible();
    const firstGrocery = page.getByRole("checkbox").first();
    await expect(firstGrocery).toHaveAttribute("aria-checked", "false");
    await firstGrocery.click();
    await expect(firstGrocery).toHaveAttribute("aria-checked", "true");
    await assertNoOverflowOrForbiddenCopy();

    // 2. Assistant -> 此刻吃什么 -> 附近找店 + poi_id 实测菜品抽屉
    await page.getByRole("button", { name: "返回今日" }).click();
    await expect(page.getByRole("heading", { name: "今天" })).toBeVisible();
    await page.getByRole("button", { name: "助手" }).click();
    await expect(page.getByRole("heading", { name: "助手" })).toBeVisible();
    await page.getByRole("button", { name: "吃什么" }).click();
    await expect(page.getByRole("tab")).toHaveCount(4);
    await page.getByRole("tab", { name: "附近找店" }).click();
    await expect(page.getByRole("heading", { name: "去过的好店" })).toBeVisible();
    await expect(page.getByText(/潮味鲜牛肉火锅/).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "附近发现" })).toBeVisible();
    await expect(page.getByText(/麦当劳/).first()).toBeVisible();
    await assertNoOverflowOrForbiddenCopy();

    await page
      .getByRole("button", { name: /去过了 · 记录实测菜/ })
      .first()
      .click();
    await expect(page.getByText("记录实测菜品", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "绑定至该门店白名单" }).click();
    await expect(page.getByText("记录实测菜品", { exact: true })).toHaveCount(0);

    // 3. Trend -> 本周节奏与发现 + 好店白名单抽屉
    await page.getByRole("button", { name: "返回今日" }).click();
    await page.getByRole("button", { name: "趋势" }).click();
    await expect(page.getByRole("heading", { name: "趋势" })).toBeVisible();
    await expect(page.getByTestId("weekly-insights-card")).toBeVisible();
    await expect(page.getByRole("heading", { name: "本周节奏与发现" })).toBeVisible();
    await expect(page.getByText(/本周达标 5\/7 天/)).toBeVisible();
    await assertNoOverflowOrForbiddenCopy();

    await page.getByRole("button", { name: /好店白名单/ }).click();
    await expect(page.getByRole("heading", { name: "好店白名单" })).toBeVisible();
    await expect(page.getByRole("button", { name: "一键记今日" }).first()).toBeVisible();
    await assertNoOverflowOrForbiddenCopy();

    expect(errors).toEqual([]);
  });
});
