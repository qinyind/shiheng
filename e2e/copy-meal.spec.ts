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
const RICE = { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 }
const CHICKEN = { carbs: 0, protein: 25, fat: 4, kcal: 136 }

function todayKey(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00`)
  d.setDate(d.getDate() + days)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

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
    ...rest,
  }
}

test('复制昨天午饭：去掉鸡胸、米饭改 150，源日不动', async ({ page }) => {
  const today = todayKey()
  const yesterday = shiftDate(today, -1)
  await seedState(
    page,
    baseState({
      entries: [
        { id: 'e1', dateKey: yesterday, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: RICE },
        { id: 'e2', dateKey: yesterday, mealID: 'lunch', foodName: '熟鸡胸肉', grams: 150, per100: CHICKEN },
      ],
    }),
  )
  await page.goto('/')
  await waitForHome(page)

  await page.getByLabel('复制到午饭').click()
  await expect(page.getByText('复制到午饭')).toBeVisible()
  await page.getByLabel('选择熟鸡胸肉').click()
  await page.getByLabel('熟米饭克数').fill('150')
  await page.getByLabel('复制1项到午饭').click()

  await expect(page.getByText('熟米饭').first()).toBeVisible()
  await expect(page.getByText('150g').first()).toBeVisible()
  await expect(page.getByText('熟鸡胸肉')).toHaveCount(0)

  const stored = await page.evaluate((key) => localStorage.getItem(key), STATE_KEY)
  const parsed = JSON.parse(stored ?? '{}') as { entries: Array<{ id: string; dateKey: string; foodName: string; grams: number }> }
  const source = parsed.entries.filter((entry) => entry.dateKey === yesterday)
  expect(source).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'e1', foodName: '熟米饭', grams: 100 }),
      expect.objectContaining({ id: 'e2', foodName: '熟鸡胸肉', grams: 150 }),
    ]),
  )
  const copies = parsed.entries.filter((entry) => entry.dateKey === today)
  expect(copies).toHaveLength(1)
  expect(copies[0].id).not.toBe('e1')
  expect(copies[0].foodName).toBe('熟米饭')
  expect(copies[0].grams).toBe(150)

  await page.getByLabel('前一天').click()
  await expect(page.getByText('熟米饭').first()).toBeVisible()
  await expect(page.getByText('100g').first()).toBeVisible()
  await expect(page.getByText('熟鸡胸肉').first()).toBeVisible()
})

test('昨天是训练日不同内容时，切上次休息日拿到休息日那餐', async ({ page }) => {
  const today = todayKey()
  const yesterday = shiftDate(today, -1)
  const restDay = shiftDate(today, -3)
  await seedState(
    page,
    baseState({
      dayTypes: { [yesterday]: 'training', [restDay]: 'rest' },
      entries: [
        { id: 'train', dateKey: yesterday, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: RICE },
        { id: 'rest', dateKey: restDay, mealID: 'lunch', foodName: '熟鸡胸肉', grams: 120, per100: CHICKEN },
      ],
    }),
  )
  await page.goto('/')
  await waitForHome(page)

  await page.getByText('休息日', { exact: true }).click()
  await page.getByLabel('复制到午饭').click()
  await expect(page.getByLabel('上次休息日')).toBeVisible()
  await page.getByLabel('上次休息日').click()
  await expect(page.getByText('熟鸡胸肉')).toBeVisible()
  await page.getByLabel('复制1项到午饭').click()
  await expect(page.getByText('熟鸡胸肉').first()).toBeVisible()
  await expect(page.getByText('120g').first()).toBeVisible()
})

test('已删自定义食物仍按快照复制', async ({ page }) => {
  const today = todayKey()
  const yesterday = shiftDate(today, -1)
  const customPer100 = { carbs: 10, protein: 20, fat: 5, kcal: 165 }
  await seedState(
    page,
    baseState({
      customFoods: [],
      deletedFoodIDs: ['custom-gone'],
      entries: [
        { id: 'e-custom', dateKey: yesterday, mealID: 'lunch', foodName: '已删自定义', grams: 80, per100: customPer100 },
      ],
    }),
  )
  await page.goto('/')
  await waitForHome(page)
  await page.getByLabel('复制到午饭').click()
  await page.getByLabel('复制1项到午饭').click()
  await expect(page.getByText('已删自定义').first()).toBeVisible()
  await expect(page.getByText(/132 kcal/).first()).toBeVisible()
})

test('预览取消不写入今日', async ({ page }) => {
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
  await page.getByText('取消', { exact: true }).click()
  await expect(page.getByLabel('复制到午饭')).toBeVisible()
  const stored = await page.evaluate((key) => localStorage.getItem(key), STATE_KEY)
  const parsed = JSON.parse(stored ?? '{}') as { entries: Array<{ dateKey: string }> }
  expect(parsed.entries.filter((entry) => entry.dateKey === today)).toHaveLength(0)
})
