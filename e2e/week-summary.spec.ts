import { freezeDayTarget, shiftDate } from '@diet/domain'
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
const IN_RANGE = { carbs: 0, protein: 30, fat: 0, kcal: 250 }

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

test('历史页周报计入未记录日；记餐不被挡住', async ({ page }) => {
  const today = todayKey()
  const logged = shiftDate(today, -2)
  const snapshot = freezeDayTarget(DEFAULT_PROFILE, 'training')
  await seedState(
    page,
    baseState({
      dayTypes: confirmedToday({ [logged]: 'training' }),
      dayTargets: { [logged]: snapshot },
      entries: ['breakfast', 'lunch', 'pre', 'dinner'].map((mealID, index) => ({
        id: `e${index}`,
        dateKey: logged,
        mealID,
        foodName: '加餐',
        grams: 100,
        per100: IN_RANGE,
      })),
    }),
  )
  await page.goto('/')
  await waitForHome(page)

  await page.getByRole('tab', { name: '历史' }).click()
  await expect(page.getByText('近 7 日执行')).toBeVisible()
  await expect(page.getByText('实际记录 1/7 天', { exact: true })).toBeVisible()
  await expect(page.getByText('核心餐记齐 1/7 天', { exact: true })).toBeVisible()
  await expect(page.getByText('先多记几天，暂不调整')).toBeVisible()

  await page.getByRole('tab', { name: '今日' }).click()
  await page.getByLabel('在午饭添加食物').click()
  await expect(page.getByText('本餐推荐：').first()).toBeVisible()
  await page.getByText('熟米饭', { exact: true }).click()
  await page.getByLabel('熟米饭克数').fill('100')
  await page.getByLabel('添加1项到午饭').click()
  await expect(page.getByText('食衡').first()).toBeVisible()
  await expect(page.getByText('熟米饭').first()).toBeVisible()
})

test('两天缺午饭只给一条下一步；记餐不被挡住', async ({ page }) => {
  const today = todayKey()
  const first = shiftDate(today, -3)
  const second = shiftDate(today, -2)
  const snapshot = freezeDayTarget(DEFAULT_PROFILE, 'training')
  const meals = ['breakfast', 'pre', 'dinner']
  await seedState(
    page,
    baseState({
      dayTypes: confirmedToday({ [first]: 'training', [second]: 'training' }),
      dayTargets: { [first]: snapshot, [second]: snapshot },
      entries: [first, second].flatMap((dateKey, day) =>
        meals.map((mealID, index) => ({
          id: `e${day}-${index}`,
          dateKey,
          mealID,
          foodName: '加餐',
          grams: 100,
          per100: IN_RANGE,
        })),
      ),
    }),
  )
  await page.goto('/')
  await waitForHome(page)

  await page.getByRole('tab', { name: '历史' }).click()
  await expect(page.getByText('近 7 日执行')).toBeVisible()
  await expect(page.getByText('下周把午饭记上')).toBeVisible()
  await expect(page.getByText('近 7 日有 2 天没记午饭')).toBeVisible()
  await expect(page.getByText('把热量吃进合理区间')).toHaveCount(0)

  await page.getByRole('tab', { name: '今日' }).click()
  await page.getByLabel('在午饭添加食物').click()
  await expect(page.getByText('本餐推荐：').first()).toBeVisible()
  await page.getByText('熟米饭', { exact: true }).click()
  await page.getByLabel('熟米饭克数').fill('100')
  await page.getByLabel('添加1项到午饭').click()
  await expect(page.getByText('食衡').first()).toBeVisible()
  await expect(page.getByText('熟米饭').first()).toBeVisible()
})
