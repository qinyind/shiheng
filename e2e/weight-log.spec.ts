import { test, expect, type Page } from '@playwright/test'
import { confirmedToday, todayKey, waitForHome } from './helpers'

const DEFAULT_PROFILE = {
  sex: 'male' as const,
  age: 27,
  height: 180,
  weight: 73,
  goal: 'cut' as const,
  timing: 'beforeDinner' as const,
  level: 'beginner' as const,
  cardioDaily: 100,
}

const STATE_KEY = 'meal-meter-native-state-v1'

function baseState(extra: Record<string, unknown> = {}) {
  return {
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: confirmedToday(),
    dayTargets: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
    setupCompleted: true,
    trainingDaysPerWeek: 4,
    weightLogs: [],
    deletedWeightDates: [],
    ...extra,
  }
}

async function seedState(page: Page, state: unknown) {
  await page.addInitScript(([key, s]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s))
  }, [STATE_KEY, state])
}

test('本周无称可记下体重，历史可见，记餐不被挡住', async ({ page }) => {
  const today = todayKey()
  await seedState(page, baseState())
  await page.goto('/')
  await waitForHome(page)

  await expect(page.getByText('记一下体重')).toBeVisible()
  await page.getByRole('textbox', { name: '本次体重' }).fill('74.2')
  await page.getByLabel('记下体重').click()
  await expect(page.getByText('记一下体重')).toHaveCount(0)

  await page.getByRole('tab', { name: '历史' }).click()
  await expect(page.getByText('称重不足，暂无均线').first()).toBeVisible()
  await expect(page.getByText('74.2 kg')).toBeVisible()

  await page.getByRole('tab', { name: '今日' }).click()
  await page.getByLabel('在午饭添加食物').click()
  await expect(page.getByText('本餐推荐：').first()).toBeVisible()
  await page.getByText('熟米饭', { exact: true }).click()
  await page.getByLabel('熟米饭克数').fill('100')
  await page.getByLabel('添加1项到午饭').click()
  await expect(page.getByText('食衡').first()).toBeVisible()
  await expect(page.getByText('熟米饭').first()).toBeVisible()

  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), STATE_KEY)
  expect(stored.weightLogs).toEqual([{ dateKey: today, kg: 74.2, source: 'manual' }])
})
