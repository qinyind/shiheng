import { expect, type Page } from '@playwright/test'

export function todayKey(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

export function confirmedToday(extra: Record<string, 'training' | 'rest'> = {}): Record<string, 'training' | 'rest'> {
  return { [todayKey()]: 'training', ...extra }
}

// hydration 完成后：已完成用户今日品牌可见；未完成用户设置弹层盖住今日。
// 现有主路径测试要进今日，遇到设置就跳过示例。
// 不要在这里自动确认训练情境（会把 F2-01 功能测没）。
export async function waitForHome(page: Page) {
  const skip = page.getByLabel('先看看示例方案')
  const brand = page.getByText('食衡').first()
  // 两者都在 DOM 里（弹层盖住今日），不能用 locator.or + toBeVisible（strict mode）。
  await Promise.race([
    skip.waitFor({ state: 'visible' }),
    brand.waitFor({ state: 'visible' }),
  ])
  if (await skip.isVisible()) await skip.click()
  await expect(brand).toBeVisible()
}
