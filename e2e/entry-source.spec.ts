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
const RICE = { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 }

function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00`)
  d.setDate(d.getDate() + days)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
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
    weightLogs: [],
    deletedWeightDates: [],
    planVersions: [],
    ...rest,
  }
}

async function seedState(page: Page, state: unknown) {
  await page.addInitScript(([key, s]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s))
  }, [STATE_KEY, state])
}

async function storedEntries(page: Page) {
  return page.evaluate((key) => {
    const parsed = JSON.parse(localStorage.getItem(key) || '{}') as {
      entries?: Array<{ foodName: string; grams: number; source?: string; dateKey: string }>
    }
    return parsed.entries ?? []
  }, STATE_KEY)
}

test('今日加熟米饭不标来源', async ({ page }) => {
  await seedState(page, baseState())
  await page.goto('/')
  await waitForHome(page)

  await page.getByLabel('在午饭添加食物').click()
  await page.getByLabel('熟米饭', { exact: true }).click()
  await page.getByLabel('熟米饭克数').fill('100')
  await page.getByLabel('添加1项到午饭').click()

  await expect(page.getByText('熟米饭').first()).toBeVisible()
  await expect(page.getByText('100g').first()).toBeVisible()
  await expect(page.getByText(/· (AI|复制|模板)/)).toHaveCount(0)
  const today = todayKey()
  const lunch = (await storedEntries(page)).filter((entry) => entry.dateKey === today && entry.foodName === '熟米饭')
  expect(lunch).toHaveLength(1)
  expect(lunch[0].source).toBe('manual')
})

test('复制一餐后见复制标', async ({ page }) => {
  const today = todayKey()
  const yesterday = shiftDate(today, -1)
  await seedState(
    page,
    baseState({
      entries: [{ id: 'e1', dateKey: yesterday, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: RICE }],
    }),
  )
  await page.goto('/')
  await waitForHome(page)

  await page.getByLabel('复制到午饭').click()
  await page.getByLabel('复制1项到午饭').click()

  await expect(page.getByText(/· 复制/).first()).toBeVisible()
  const copies = (await storedEntries(page)).filter((entry) => entry.dateKey === today)
  expect(copies).toHaveLength(1)
  expect(copies[0].source).toBe('copy')
})
