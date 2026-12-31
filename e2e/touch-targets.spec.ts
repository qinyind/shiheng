import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

interface ControlViolation {
  label: string;
  tag: string;
  role: string | null;
  width: number;
  height: number;
}

interface TouchAuditReport {
  state: string;
  totalControls: number;
  overflowPx: number;
  violations: ControlViolation[];
}

const INTERACTIVE_SELECTOR = [
  "button",
  'input:not([type="hidden"])',
  "select",
  "textarea",
  "a[href]",
  '[role="tab"]',
  '[role="option"]',
  '[role="switch"]',
  '[role="radio"]',
  '[role="checkbox"]',
].join(", ");

const MIN_TOUCH_PX = 43.9; // 44px minimum allowing 0.1px subpixel rounding

async function collectTouchAudit(page: Page, state: string): Promise<TouchAuditReport> {
  return page.evaluate(
    ({ selector, minPx, stateLabel }) => {
      const isVisible = (el: Element): boolean => {
        const style = window.getComputedStyle(el);
        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          Number(style.opacity) === 0
        ) {
          return false;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        if (el.closest('[aria-hidden="true"]')) return false;
        return true;
      };

      const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(isVisible);
      const scope: ParentNode = dialogs.length > 0 ? dialogs[dialogs.length - 1] : document;

      const elements = Array.from(scope.querySelectorAll(selector)).filter((el) => {
        if (!isVisible(el)) return false;
        // Skip off-screen elements clipped outside horizontal scroll containers only if completely hidden
        return true;
      });

      const violations: ControlViolation[] = [];
      for (const el of elements) {
        const rect = el.getBoundingClientRect();
        if (rect.width < minPx || rect.height < minPx) {
          const ariaLabel = el.getAttribute("aria-label");
          const text = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
          const placeholder = el.getAttribute("placeholder");
          violations.push({
            label: ariaLabel || text || placeholder || el.tagName.toLowerCase(),
            tag: el.tagName.toLowerCase(),
            role: el.getAttribute("role"),
            width: Math.round(rect.width * 10) / 10,
            height: Math.round(rect.height * 10) / 10,
          });
        }
      }

      return {
        state: stateLabel,
        totalControls: elements.length,
        overflowPx: document.documentElement.scrollWidth - window.innerWidth,
        violations,
      };
    },
    { selector: INTERACTIVE_SELECTOR, minPx: MIN_TOUCH_PX, stateLabel: state },
  );
}

async function assertTouchTargetsCompliant(page: Page, state: string) {
  // Let sheet/drawer enter transitions settle before measuring bounding boxes
  await page.waitForTimeout(250);
  const report = await collectTouchAudit(page, state);
  expect(
    report.overflowPx,
    `[${state}] Horizontal overflow detected (${report.overflowPx}px)`,
  ).toBeLessThanOrEqual(0);
  expect(
    report.totalControls,
    `[${state}] Expected interactive controls to be audited`,
  ).toBeGreaterThan(0);
  expect(
    report.violations,
    `[${state}] Undersized (<44x44px) interactive controls:\n${JSON.stringify(report.violations, null, 2)}`,
  ).toEqual([]);
}

async function assertNoSiblingOverlap(page: Page, selector: string, label: string) {
  const overlaps = await page.evaluate((sel) => {
    const els = Array.from(document.querySelectorAll(sel));
    const rects = els.map((el) => ({
      text: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 24),
      rect: el.getBoundingClientRect(),
    }));
    const found: string[] = [];
    const tolerance = 0.5;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].rect;
        const b = rects[j].rect;
        const xOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const yOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (xOverlap > tolerance && yOverlap > tolerance) {
          found.push(
            `${rects[i].text} overlaps ${rects[j].text} by ${xOverlap.toFixed(1)}x${yOverlap.toFixed(1)}px`,
          );
        }
      }
    }
    return found;
  }, selector);

  expect(overlaps, `[${label}] Sibling hit-box overlap detected`).toEqual([]);
}

test.describe("Mobile 44x44px Touch-Target Compliance Gate (390x844)", () => {
  test("enforces >=44x44px touch targets and zero overflow across all 12 screens and modal sheets", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "食衡" })).toBeVisible();
    await page.getByRole("button", { name: "演示数据快速预览" }).click();
    await expect(page.getByRole("heading", { name: "今天" })).toBeVisible();

    // 1. TodayPage + FloatingNav verification
    await assertTouchTargetsCompliant(page, "1. TodayPage");
    const navMetrics = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="主导航"]');
      if (!nav) return null;
      const navRect = nav.getBoundingClientRect();
      const tabs = Array.from(nav.querySelectorAll("button")).map((btn) => {
        const r = btn.getBoundingClientRect();
        return {
          text: (btn.textContent ?? "").trim(),
          width: Math.round(r.width * 10) / 10,
          height: Math.round(r.height * 10) / 10,
        };
      });
      return { navHeight: Math.round(navRect.height * 10) / 10, tabs };
    });
    expect(navMetrics).not.toBeNull();
    expect(navMetrics!.navHeight).toBeGreaterThanOrEqual(61.5);
    expect(navMetrics!.tabs).toHaveLength(3);
    for (const tab of navMetrics!.tabs) {
      expect(tab.width, `FloatingNav tab ${tab.text} width`).toBeGreaterThanOrEqual(MIN_TOUCH_PX);
      expect(tab.height, `FloatingNav tab ${tab.text} height`).toBeGreaterThanOrEqual(MIN_TOUCH_PX);
    }

    // 2. MealDetailSheet
    await page
      .getByRole("button", { name: /青椒肉丝饭|水煮蛋燕麦牛奶/ })
      .first()
      .click();
    await expect(page.getByRole("heading", { name: "餐次详情" })).toBeVisible();
    await assertTouchTargetsCompliant(page, "2. MealDetailSheet");
    await page.getByRole("button", { name: "关闭餐次详情" }).click();
    await expect(page.getByRole("heading", { name: "餐次详情" })).toHaveCount(0);

    // 3. QuickLogSheet
    await page.getByRole("button", { name: "记一笔" }).click();
    await expect(page.getByRole("heading", { name: "记一笔" })).toBeVisible();
    await assertTouchTargetsCompliant(page, "3. QuickLogSheet");

    // 4. TemplatesSheet
    await page.getByText("从常吃模板选").click();
    await expect(page.getByRole("heading", { name: "常吃模板" })).toBeVisible();
    await assertTouchTargetsCompliant(page, "4. TemplatesSheet");
    await page.getByRole("button", { name: "关闭模板" }).click();
    await expect(page.getByRole("heading", { name: "常吃模板" })).toHaveCount(0);

    // 5. FoodSearchSheet
    await page.getByRole("button", { name: "记一笔" }).click();
    await page.getByText("搜索食物库").click();
    await expect(page.getByRole("heading", { name: "搜索食物库" })).toBeVisible();
    await assertTouchTargetsCompliant(page, "5. FoodSearchSheet");
    await page.getByRole("button", { name: "关闭食物库" }).click();
    await expect(page.getByRole("heading", { name: "搜索食物库" })).toHaveCount(0);

    // 6. ScannedFoodsSheet
    await page.getByRole("button", { name: "记一笔" }).click();
    await page.getByText("扫码食物库").click();
    await expect(page.getByRole("heading", { name: "扫码食物库" })).toBeVisible();
    await assertTouchTargetsCompliant(page, "6. ScannedFoodsSheet");
    await page.getByRole("button", { name: "关闭扫码食物库" }).click();
    await expect(page.getByRole("heading", { name: "扫码食物库" })).toHaveCount(0);

    // 7. RecoveryPage
    await page.getByRole("button", { name: "记一笔" }).click();
    await page.getByText("聚餐吃超了？去恢复").click();
    await expect(page.getByRole("heading", { name: "聚餐恢复" })).toBeVisible();
    await assertTouchTargetsCompliant(page, "7. RecoveryPage");
    await page.getByRole("button", { name: "返回今日" }).click();
    await expect(page.getByRole("heading", { name: "今天" })).toBeVisible();

    // 8. PlanPage (+ 7-day strip overlap check)
    await page.getByRole("button", { name: "周计划" }).click();
    await expect(page.getByRole("heading", { name: "周计划" })).toBeVisible();
    await expect(page.getByRole("option")).toHaveCount(7);
    await assertTouchTargetsCompliant(page, "8. PlanPage");
    await assertNoSiblingOverlap(page, '[role="option"]', "PlanPage 7-day strip");
    await page.getByRole("button", { name: "返回今日" }).click();
    await expect(page.getByRole("heading", { name: "今天" })).toBeVisible();

    // 9. AssistantPage (log) + composer overlap check
    await page.getByRole("button", { name: "助手" }).click();
    await expect(page.getByRole("heading", { name: "助手" })).toBeVisible();
    await assertTouchTargetsCompliant(page, "9. AssistantPage (log)");
    await assertNoSiblingOverlap(
      page,
      'form button, form input:not([type="hidden"])',
      "AssistantPage composer bar",
    );

    // 10. AssistantPage (gram-edit)
    await page.locator('button[aria-label^="调整"][aria-label$="克重"]').first().click();
    await expect(page.getByRole("button", { name: "好" })).toBeVisible();
    await assertTouchTargetsCompliant(page, "10. AssistantPage (gram-edit)");
    await page.getByRole("button", { name: "好" }).click();
    await page.getByRole("button", { name: "返回今日" }).click();
    await expect(page.getByRole("heading", { name: "今天" })).toBeVisible();

    // 11. TrendPage
    await page.getByRole("button", { name: "趋势" }).click();
    await expect(page.getByRole("heading", { name: "趋势" })).toBeVisible();
    await assertTouchTargetsCompliant(page, "11. TrendPage");

    // 12. ProfilePage
    await page.getByRole("button", { name: "个人主页" }).click();
    await expect(page.getByRole("heading", { name: "我的" })).toBeVisible();
    await assertTouchTargetsCompliant(page, "12. ProfilePage");
  });

  test("automatically flags any newly introduced <44x44px interactive control", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "演示数据快速预览" }).click();
    await expect(page.getByRole("heading", { name: "今天" })).toBeVisible();

    await page.evaluate(() => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("aria-label", "测试过小按钮");
      btn.style.width = "28px";
      btn.style.height = "28px";
      btn.style.position = "fixed";
      btn.style.top = "10px";
      btn.style.left = "10px";
      btn.style.zIndex = "9999";
      document.body.appendChild(btn);
    });

    const report = await collectTouchAudit(page, "Regression check");
    expect(report.violations.some((v) => v.label === "测试过小按钮")).toBe(true);
  });
});
