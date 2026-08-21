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
    entries: Array<{ id: string; dateKey: string; foodName: string; grams: number }>
    templates: Array<{ id: string; name: string; dayType: string; items: Array<{ foodName: string; grams: number }> }>
  }
}

test('午饭米饭+鸡胸存模板，清空后按预览加入回来', async ({ page }) => {
  const today = todayKey()
  await seedState(
    page,
    baseState({
      entries: [
        { id: 'e1', dateKey: today, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: RICE },
        { id: 'e2', dateKey: today, mealID: 'lunch', foodName: '熟鸡胸肉', grams: 150, per100: CHICKEN },
      ],
    }),
  )
  await page.goto('/')
  await waitForHome(page)

  await page.getByLabel('打开午饭模板').click()
  await page.getByLabel('模板名称').fill('训练午饭')
  await page.getByLabel('保存午饭模板').click()
  await expect(page.getByLabel('加入训练午饭')).toBeVisible()
  await page.getByText('取消', { exact: true }).click()

  await page.getByText('清空当天').click()
  await page.getByText('清空', { exact: true }).click()
  await expect(page.getByText('熟米饭')).toHaveCount(0)
  await page.getByLabel('确认今天为力训日').click()

  await page.getByLabel('打开午饭模板').click()
  await page.getByLabel('加入训练午饭').click()
  await page.getByLabel('选择熟鸡胸肉').click()
  await page.getByLabel('熟米饭克数').fill('150')
  await page.getByLabel('加入1项到午饭').click()

  await expect(page.getByText('熟米饭').first()).toBeVisible()
  await expect(page.getByText('150g').first()).toBeVisible()
  await expect(page.getByText('熟鸡胸肉')).toHaveCount(0)

  const parsed = await readState(page)
  const todayEntries = parsed.entries.filter((entry) => entry.dateKey === today)
  expect(todayEntries).toHaveLength(1)
  expect(todayEntries[0].id).not.toBe('e1')
  expect(todayEntries[0].foodName).toBe('熟米饭')
  expect(todayEntries[0].grams).toBe(150)
  expect(parsed.templates).toHaveLength(1)
  expect(parsed.templates[0].name).toBe('训练午饭')
  expect(parsed.templates[0].items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ foodName: '熟米饭', grams: 100 }),
      expect.objectContaining({ foodName: '熟鸡胸肉', grams: 150 }),
    ]),
  )
})

test('改名和删模板不改已加入的历史', async ({ page }) => {
  const today = todayKey()
  await seedState(
    page,
    baseState({
      entries: [{ id: 'applied', dateKey: today, mealID: 'lunch', foodName: '熟米饭', grams: 150, per100: RICE }],
      templates: [
        {
          id: 't1',
          name: '训练午饭',
          dayType: 'training',
          items: [{ foodName: '熟米饭', grams: 100, per100: RICE }],
        },
      ],
    }),
  )
  await page.goto('/')
  await waitForHome(page)

  await page.getByLabel('打开午饭模板').click()
  await page.getByLabel('编辑训练午饭').click()
  await page.getByLabel('模板名称').fill('休息午饭')
  await page.getByLabel('休息日').click()
  await page.getByLabel('保存模板').click()
  await expect(page.getByLabel('加入休息午饭')).toBeVisible()

  await page.getByLabel('删除休息午饭').click()
  await expect(page.getByText('删除模板？')).toBeVisible()
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.getByText('还没有模板。记下这餐后可以存下来。')).toBeVisible()
  await page.getByRole('dialog').filter({ hasText: '还没有模板' }).getByText('取消', { exact: true }).click()

  await expect(page.getByText('熟米饭').first()).toBeVisible()
  await expect(page.getByText('150g').first()).toBeVisible()
  const parsed = await readState(page)
  expect(parsed.entries).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: 'applied', foodName: '熟米饭', grams: 150 })]),
  )
  expect(parsed.templates).toHaveLength(0)
})
