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

function baseState() {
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
  }
}

async function seedState(page: Page) {
  await page.addInitScript(([key, s]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s))
  }, [STATE_KEY, baseState()])
}

test('资料进入意见反馈，四级和禁止句可见，没有外链', async ({ page }) => {
  await seedState(page)
  await page.goto('/')
  await waitForHome(page)

  await page.getByRole('tab', { name: '我的' }).click()
  await expect(page.getByLabel('意见反馈', { exact: true })).toBeVisible()
  await page.getByLabel('意见反馈', { exact: true }).click()

  await expect(page.getByText('数据损失', { exact: true })).toBeVisible()
  await expect(page.getByText('流程阻断', { exact: true })).toBeVisible()
  await expect(page.getByText('高频摩擦', { exact: true })).toBeVisible()
  await expect(page.getByText('功能建议', { exact: true })).toBeVisible()
  await expect(page.getByText('不要发送食物明细、照片、体重或其他身体数据。')).toBeVisible()
  await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0)
  await expect(page.locator('a[href^="http"]')).toHaveCount(0)
})
