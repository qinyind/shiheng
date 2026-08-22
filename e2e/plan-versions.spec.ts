import { planLabelFor } from '@diet/domain'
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
    weightLogs: [],
    deletedWeightDates: [],
    planVersions: [],
  }
}

async function seedState(page: Page) {
  await page.addInitScript(([key, s]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s))
  }, [STATE_KEY, baseState()])
}

async function storedState(page: Page) {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), STATE_KEY)
}

test('改方案需确认；取消不落盘，确认后时间线可见', async ({ page }) => {
  await seedState(page)
  await page.goto('/')
  await waitForHome(page)
  await page.getByRole('tab', { name: '我的' }).click()
  await expect(page.getByRole('textbox', { name: '体重', exact: true })).toBeVisible()
  await expect(page.getByText('还没有方案调整记录')).toBeVisible()

  await page.getByLabel('5 减脂 · 晚饭前练').click()
  await page.getByText('8 减脂 · 无力训者', { exact: true }).click()
  await page.getByLabel('保存修改').click()
  await expect(page.getByText('确认调整方案？')).toBeVisible()
  await expect(page.getByText('当前：5 减脂 · 晚饭前训练')).toBeVisible()

  await page.getByText('取消', { exact: true }).click()
  await expect(page.getByText('确认调整方案？')).toHaveCount(0)
  expect((await storedState(page)).profile.timing).toBe('beforeDinner')
  expect((await storedState(page)).planVersions ?? []).toEqual([])

  await page.getByLabel('保存修改').click()
  await expect(page.getByText('确认调整方案？')).toBeVisible()
  await page.getByLabel('确认调整').click()
  await expect(page.getByText('确认调整方案？')).toHaveCount(0)
  await expect(page.getByText(planLabelFor({ ...DEFAULT_PROFILE, timing: 'none' })).first()).toBeVisible()
  await expect(page.getByText('手动调整方案')).toBeVisible()
  await expect.poll(async () => (await storedState(page)).profile.timing).toBe('none')
  await expect.poll(async () => ((await storedState(page)).planVersions ?? []).length).toBe(1)
})
