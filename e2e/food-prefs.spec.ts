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

function formatDate(dateKey: string): string {
  const [year, month, day] = dateKey.split('-').map(Number)
  const weekdays = ['日', '一', '二', '三', '四', '五', '六']
  const weekday = weekdays[new Date(year, month - 1, day).getDay()]
  return `${month}月${day}日 周${weekday}`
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
    favorites: {},
    defaultPortions: {},
    ...rest,
  }
}

async function readState(page: Page) {
  const stored = await page.evaluate((key) => localStorage.getItem(key), STATE_KEY)
  return JSON.parse(stored ?? '{}') as {
    entries: Array<{ dateKey: string; mealID: string; foodName: string; grams: number }>
    favorites: Record<string, boolean>
    defaultPortions: Record<string, number>
  }
}

test('最近 + 份量：昨天午饭 180g 预填并添加', async ({ page }) => {
  const today = todayKey()
  const yesterday = shiftDate(today, -1)
  await seedState(
    page,
    baseState({
      entries: [{ id: 'e-y', dateKey: yesterday, mealID: 'lunch', foodName: '熟米饭', grams: 180, per100: RICE }],
    }),
  )
  await page.goto('/')
  await waitForHome(page)
  await page.getByLabel('在午饭添加食物').click()
  await expect(page.getByText('最近')).toBeVisible()
  await expect(page.getByText('180g')).toBeVisible()
  await page.getByLabel('熟米饭').first().click()
  await expect(page.getByLabel('熟米饭克数')).toHaveValue('180')
  await page.getByLabel('添加1项到午饭').click()
  await expect(page.getByText('熟米饭').first()).toBeVisible()
  await expect(page.getByText('180g').first()).toBeVisible()
  const parsed = await readState(page)
  const todayLunch = parsed.entries.filter((entry) => entry.dateKey === today && entry.mealID === 'lunch')
  expect(todayLunch).toHaveLength(1)
  expect(todayLunch[0].grams).toBe(180)
})

test('收藏写盘：true 再 false，key 仍在', async ({ page }) => {
  await seedState(page, baseState())
  await page.goto('/')
  await waitForHome(page)
  await page.getByLabel('在午饭添加食物').click()
  await page.getByLabel('收藏熟米饭').click()
  let parsed = await readState(page)
  expect(parsed.favorites['米饭']).toBe(true)
  await page.getByLabel('取消收藏熟米饭').first().click()
  parsed = await readState(page)
  expect(parsed.favorites['米饭']).toBe(false)
  expect(Object.prototype.hasOwnProperty.call(parsed.favorites, '米饭')).toBe(true)
})

test('清空今日不丢收藏和份量', async ({ page }) => {
  const today = todayKey()
  await seedState(
    page,
    baseState({
      favorites: { 米饭: true },
      defaultPortions: { 米饭: 180 },
      entries: [{ id: 'e-today', dateKey: today, mealID: 'lunch', foodName: '熟米饭', grams: 180, per100: RICE }],
    }),
  )
  await page.goto('/')
  await waitForHome(page)
  await page.getByText('清空当天', { exact: true }).click()
  await page.getByText('清空', { exact: true }).click()
  await expect(page.getByText('熟米饭')).toHaveCount(0)
  const parsed = await readState(page)
  expect(parsed.favorites['米饭']).toBe(true)
  expect(parsed.defaultPortions['米饭']).toBe(180)
})

test('食物 tab 记录到午饭，留在食物页', async ({ page }) => {
  const today = todayKey()
  await seedState(page, baseState({ favorites: { 米饭: true } }))
  await page.goto('/')
  await waitForHome(page)
  await page.getByRole('tab', { name: '食物' }).click()
  await page.getByLabel('记录熟米饭').click()
  await page.getByLabel('添加到午饭').click()
  expect(page.url()).toContain('foods')
  await page.getByRole('tab', { name: '今日' }).click()
  await expect(page.getByText('熟米饭').first()).toBeVisible()
  const parsed = await readState(page)
  const lunch = parsed.entries.filter((entry) => entry.dateKey === today && entry.mealID === 'lunch')
  expect(lunch).toHaveLength(1)
  expect(lunch[0].foodName).toBe('熟米饭')
  expect(lunch[0].grams).toBe(100)
})

test('前一天进入食物 tab，横幅与记录都是昨天', async ({ page }) => {
  const today = todayKey()
  const yesterday = shiftDate(today, -1)
  await seedState(page, baseState({ favorites: { 米饭: true } }))
  await page.goto('/')
  await waitForHome(page)
  await page.getByLabel('前一天').click()
  await page.getByRole('tab', { name: '食物' }).click()
  await expect(page.getByText(`记录到 ${formatDate(yesterday)}`)).toBeVisible()
  await page.getByLabel('记录熟米饭').click()
  await page.getByLabel('添加到午饭').click()
  const parsed = await readState(page)
  expect(parsed.entries.some((entry) => entry.dateKey === yesterday && entry.mealID === 'lunch')).toBe(true)
  expect(parsed.entries.some((entry) => entry.dateKey === today)).toBe(false)
})
