import { test, expect, type Page } from '@playwright/test'
import { confirmedToday, waitForHome } from './helpers'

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
    ...extra,
  }
}

async function seedState(page: Page, state: unknown) {
  await page.addInitScript(([key, s]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s))
  }, [STATE_KEY, state])
}

test('资料进入餐次提醒，Web 说明可见，打开早饭后 reload 仍开', async ({ page }) => {
  await seedState(page, baseState())
  await page.goto('/')
  await waitForHome(page)

  await page.getByRole('tab', { name: '我的' }).click()
  await expect(page.getByLabel('餐次提醒')).toBeVisible()
  await page.getByLabel('餐次提醒').click()

  await expect(page.getByText('通知只在 iPhone 和 Android 生效')).toBeVisible()
  await page.getByLabel('开启早饭提醒').click()
  await expect(page.getByLabel('关闭早饭提醒')).toBeVisible()
  await expect
    .poll(async () => {
      const stored = await page.evaluate((key) => localStorage.getItem(key), STATE_KEY)
      return stored ? JSON.parse(stored).reminderPrefs?.mealEnabled?.breakfast === true : false
    })
    .toBe(true)

  await page.reload()
  await expect(page.getByText('通知只在 iPhone 和 Android 生效')).toBeVisible()
  await expect(page.getByLabel('关闭早饭提醒')).toBeVisible()

  const stored = await page.evaluate((key) => localStorage.getItem(key), STATE_KEY)
  expect(stored).toBeTruthy()
  const parsed = JSON.parse(stored as string)
  expect(parsed.reminderPrefs.mealEnabled.breakfast).toBe(true)
})
