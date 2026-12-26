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
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
});
