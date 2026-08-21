import { test, expect, type Page } from '@playwright/test'

const DEFAULT_PROFILE = {
  sex: 'male',
  age: 27,
  height: 180,
  weight: 73,
  goal: 'cut',
  timing: 'beforeDinner',
  level: 'beginner',
  cardioDaily: 100,
}

const STATE_KEY = 'meal-meter-native-state-v1'

function emptyState(extra: Record<string, unknown> = {}) {
  return {
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    dayTargets: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
    ...extra,
  }
}

async function seedState(page: Page, state: unknown) {
  await page.addInitScript(([key, s]) => {
    localStorage.setItem(key, JSON.stringify(s))
  }, [STATE_KEY, state])
}

test('未完成设置：示例标记可见，跳过后仍在', async ({ page }) => {
  await seedState(page, emptyState({ setupCompleted: false }))
  await page.goto('/')
  await expect(page.getByLabel('先看看示例方案')).toBeVisible()
  await page.getByLabel('先看看示例方案').click()
  await expect(page.getByText('食衡').first()).toBeVisible()
  await expect(page.getByLabel('示例方案 · 点此用真实资料计算目标')).toBeVisible()
  await expect(page.getByText('示例 · 力训日 · 减脂配额').first()).toBeVisible()
})

test('完成设置后示例消失，记第一餐余量变化', async ({ page }) => {
  await seedState(page, emptyState({ setupCompleted: false }))
  await page.goto('/')
  await expect(page.getByLabel('开始记录')).toBeVisible()
  await expect(page.getByText('力训水平')).toHaveCount(0)
  await expect(page.getByText('日均有氧消耗')).toHaveCount(0)
  await page.getByLabel('开始记录').click()

  await expect(page.getByText('本餐推荐：').first()).toBeVisible()
  await page.getByText('熟米饭', { exact: true }).click()
  await page.getByLabel('熟米饭克数').fill('100')
  await page.getByLabel(/添加1项到/).click()

  await expect(page.getByText('食衡').first()).toBeVisible()
  await expect(page.getByLabel('示例方案 · 点此用真实资料计算目标')).toHaveCount(0)
  await expect(page.getByText('熟米饭', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('133', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('今天训练还是休息？')).toBeVisible()
})

test('旧存档缺 setupCompleted 不弹设置', async ({ page }) => {
  await seedState(page, emptyState())
  await page.goto('/')
  await expect(page.getByText('食衡').first()).toBeVisible()
  await expect(page.getByLabel('先看看示例方案')).toHaveCount(0)
  await expect(page.getByLabel('示例方案 · 点此用真实资料计算目标')).toHaveCount(0)
  await expect(page.getByText('今天训练还是休息？')).toBeVisible()
  await expect(page.getByText('待确认 · 减脂配额').first()).toBeVisible()
})
