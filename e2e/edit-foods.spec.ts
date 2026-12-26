import { test, expect, type Page } from '@playwright/test'
import { confirmedToday, waitForHome } from './helpers'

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
const OAT = { carbs: 60, protein: 13, fat: 7, kcal: 379 }

async function seedState(page: Page, state: unknown) {
  await page.addInitScript(([key, s]) => {
    localStorage.setItem(key, JSON.stringify(s))
  }, [STATE_KEY, state])
}

function baseState(overrides: Record<string, unknown> = {}) {
  const { dayTypes, ...rest } = overrides
  return {
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: confirmedToday((dayTypes as Record<string, 'training' | 'rest'>) ?? {}),
    dayTargets: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
    setupCompleted: true,
    trainingDaysPerWeek: 4,
    favorites: {},
    defaultPortions: {},
    templates: [],
    deletedTemplateIDs: [],
    ...rest,
  }
}

async function readState(page: Page) {
  const stored = await page.evaluate((key) => localStorage.getItem(key), STATE_KEY)
  return JSON.parse(stored ?? '{}') as {
    customFoods: Array<{ id: string; name: string; per100: typeof OAT }>
    entries: Array<{ id: string; foodName: string; per100: typeof OAT }>
  }
}

test('食材库改蛋白质，历史餐次快照不动', async ({ page }) => {
  const today = Object.keys(confirmedToday())[0]
  await seedState(
    page,
    baseState({
      customFoods: [{ id: 'c1', name: '燕麦碗', category: '我的食材', per100: OAT }],
      entries: [{ id: 'e1', dateKey: today, mealID: 'lunch', foodName: '燕麦碗', grams: 100, per100: OAT }],
    }),
  )
  await page.goto('/')
  await waitForHome(page)

  await page.getByRole('tab', { name: '食物' }).click()
  await page.getByLabel('编辑燕麦碗').last().click()
  await expect(page.getByText('保存修改')).toBeVisible()
  await page.getByLabel('蛋白质/100g').fill('15')
  await page.getByText('保存修改').click()

  await expect(page.getByText(/蛋白质 15/)).toBeVisible()
  const parsed = await readState(page)
  expect(parsed.customFoods).toHaveLength(1)
  expect(parsed.customFoods[0].id).toBe('c1')
  expect(parsed.customFoods[0].per100.protein).toBe(15)
  expect(parsed.entries[0].id).toBe('e1')
  expect(parsed.entries[0].per100.protein).toBe(13)
})
