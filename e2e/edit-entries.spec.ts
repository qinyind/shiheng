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
    entries: Array<{ id: string; dateKey: string; mealID: string; foodName: string; grams: number; per100: typeof RICE }>
  }
}

test('午饭米饭 100 编辑成 150，id 不变', async ({ page }) => {
  const today = todayKey()
  await seedState(
    page,
    baseState({
      entries: [{ id: 'e1', dateKey: today, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: RICE }],
    }),
  )
  await page.goto('/')
  await waitForHome(page)

  await page.getByLabel('编辑熟米饭').click()
  await expect(page.getByText('编辑条目')).toBeVisible()
  await page.getByLabel('克数').fill('150')
  await page.getByLabel('保存熟米饭').click()

  await expect(page.getByText('150g').first()).toBeVisible()
  const parsed = await readState(page)
  const lunch = parsed.entries.filter((entry) => entry.dateKey === today && entry.mealID === 'lunch')
  expect(lunch).toHaveLength(1)
  expect(lunch[0].id).toBe('e1')
  expect(lunch[0].grams).toBe(150)
})

test('取消编辑不改 entries', async ({ page }) => {
  const today = todayKey()
  await seedState(
    page,
    baseState({
      entries: [{ id: 'e1', dateKey: today, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: RICE }],
    }),
  )
  await page.goto('/')
  await waitForHome(page)

  await page.getByLabel('编辑熟米饭').click()
  await page.getByLabel('克数').fill('150')
  await page.getByText('取消', { exact: true }).click()

  await expect(page.getByText('100g').first()).toBeVisible()
  const parsed = await readState(page)
  expect(parsed.entries[0].grams).toBe(100)
  expect(parsed.entries[0].id).toBe('e1')
})

test('加餐一次提交米饭+鸡胸，落盘与预览一致', async ({ page }) => {
  const today = todayKey()
  await seedState(page, baseState())
  await page.goto('/')
  await waitForHome(page)

  await page.getByLabel('在午饭添加食物').click()
  await page.getByLabel('熟米饭', { exact: true }).click()
  await page.getByLabel('熟米饭克数').fill('100')
  await page.getByLabel('熟鸡胸肉', { exact: true }).click()
  await page.getByLabel('熟鸡胸肉克数').fill('150')
  const preview = page.getByText(/合计 2 项/)
  await expect(preview).toBeVisible()
  const previewText = (await preview.textContent()) ?? ''
  await page.getByLabel('添加2项到午饭').click()

  await expect(page.getByText('食衡').first()).toBeVisible()
  await expect(page.getByText('熟米饭').first()).toBeVisible()
  await expect(page.getByText('熟鸡胸肉').first()).toBeVisible()
  const parsed = await readState(page)
  const lunch = parsed.entries.filter((entry) => entry.dateKey === today && entry.mealID === 'lunch')
  expect(lunch).toHaveLength(2)
  const rice = lunch.find((entry) => entry.foodName === '熟米饭')
  const chicken = lunch.find((entry) => entry.foodName === '熟鸡胸肉')
  expect(rice?.grams).toBe(100)
  expect(chicken?.grams).toBe(150)
  const kcal = Math.round((rice!.per100.kcal * rice!.grams + chicken!.per100.kcal * chicken!.grams) / 100)
  expect(previewText).toContain(`${kcal} kcal`)
})
