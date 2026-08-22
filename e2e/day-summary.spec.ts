import { test, expect, type Page } from '@playwright/test'
import { freezeDayTarget } from '@diet/domain'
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
const HEAVY = { carbs: 0, protein: 10, fat: 0, kcal: 500 }
const RICE = { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 }

function baseState(extra: Record<string, unknown> = {}) {
  const today = todayKey()
  return {
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: confirmedToday(),
    dayTargets: { [today]: freezeDayTarget(DEFAULT_PROFILE, 'training') },
    deletedEntryIDs: [],
    deletedFoodIDs: [],
    setupCompleted: true,
    trainingDaysPerWeek: 4,
    ...extra,
  }
}

async function seedState(page: Page, state: unknown) {
  await page.addInitScript(([key, s]) => {
    localStorage.setItem(key, JSON.stringify(s))
  }, [STATE_KEY, state])
}

test('只记午饭：未记三餐，行动补记早饭', async ({ page }) => {
  const today = todayKey()
  await seedState(
    page,
    baseState({
      entries: [{ id: 'e1', dateKey: today, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: RICE }],
    }),
  )
  await page.goto('/')
  await waitForHome(page)

  await expect(page.getByLabel('今日总结')).toBeVisible()
  await expect(page.getByText('已记录 1/4 餐')).toBeVisible()
  await expect(page.getByText('未记：早饭、练前餐、晚饭 · 练后')).toBeVisible()
  await expect(page.getByText('热量偏低')).toBeVisible()
  await expect(page.getByText('明天的一件事')).toBeVisible()
  await expect(page.getByText('补记早饭')).toBeVisible()
})

test('非零食都记且热量偏高：行动收回区间，不催零食', async ({ page }) => {
  const today = todayKey()
  await seedState(
    page,
    baseState({
      entries: [
        { id: 'b', dateKey: today, mealID: 'breakfast', foodName: '加餐', grams: 100, per100: HEAVY },
        { id: 'l', dateKey: today, mealID: 'lunch', foodName: '加餐', grams: 100, per100: HEAVY },
        { id: 'p', dateKey: today, mealID: 'pre', foodName: '加餐', grams: 100, per100: HEAVY },
        { id: 'd', dateKey: today, mealID: 'dinner', foodName: '加餐', grams: 100, per100: HEAVY },
      ],
    }),
  )
  await page.goto('/')
  await waitForHome(page)

  await expect(page.getByText('热量偏高')).toBeVisible()
  await expect(page.getByText('餐次已记完')).toBeVisible()
  await expect(page.getByText('明天把热量收回合理区间')).toBeVisible()
  await expect(page.getByText('补记零食 / 夜宵')).toHaveCount(0)
})
