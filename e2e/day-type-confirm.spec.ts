import { test, expect, type Page } from '@playwright/test'
import { todayKey, waitForHome } from './helpers'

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

function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00`)
  d.setDate(d.getDate() + days)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function pendingState(extra: Record<string, unknown> = {}) {
  return {
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: {},
    dayTargets: {},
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

async function storedState(page: Page) {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), STATE_KEY) as Promise<{
    dayTypes: Record<string, string>
    trainingDaysPerWeek: number | null
  }>
}

test('完成设置后首页待确认；确认休息；再点力训只改当天', async ({ page }) => {
  const today = todayKey()
  await seedState(page, pendingState())
  await page.goto('/')
  await waitForHome(page)

  await expect(page.getByText('今天训练还是休息？')).toBeVisible()
  await expect(page.getByText('按本周计划，今天是力训日')).toBeVisible()
  await expect(page.getByText('待确认今天是力训还是休息')).toBeVisible()
  await expect(page.getByText('待确认 · 减脂配额').first()).toBeVisible()

  await page.getByLabel('确认今天为休息日').click()
  await expect(page.getByText('今天训练还是休息？')).toHaveCount(0)
  await expect(page.getByText('休息日 · 减脂配额').first()).toBeVisible()
  await expect.poll(async () => (await storedState(page)).dayTypes[today]).toBe('rest')
  await expect.poll(async () => (await storedState(page)).trainingDaysPerWeek).toBe(4)

  await page.getByRole('button', { name: '力训日' }).click()
  await expect(page.getByText('力训日 · 减脂配额').first()).toBeVisible()
  await expect.poll(async () => (await storedState(page)).dayTypes[today]).toBe('training')
})

test('资料页改频率后历史日型不动', async ({ page }) => {
  const today = todayKey()
  const yesterday = shiftDate(today, -1)
  await seedState(
    page,
    pendingState({
      dayTypes: { [today]: 'training', [yesterday]: 'rest' },
      trainingDaysPerWeek: 4,
    }),
  )
  await page.goto('/')
  await waitForHome(page)
  await page.getByRole('tab', { name: '我的' }).click()
  await expect(page.getByText('每周训练几天')).toBeVisible()
  await page.getByLabel('5 天').click()
  await page.getByLabel('保存修改').click()
  await expect.poll(async () => (await storedState(page)).trainingDaysPerWeek).toBe(5)
  const stored = await storedState(page)
  expect(stored.dayTypes).toEqual({ [today]: 'training', [yesterday]: 'rest' })
})

test('稍后再说关闭询问，横幅仍待确认', async ({ page }) => {
  await seedState(page, pendingState())
  await page.goto('/')
  await waitForHome(page)
  await expect(page.getByText('今天训练还是休息？')).toBeVisible()
  await page.getByLabel('稍后再说').click()
  await expect(page.getByText('今天训练还是休息？')).toHaveCount(0)
  await expect(page.getByText('待确认今天是力训还是休息')).toBeVisible()
  await expect(page.getByText('待确认 · 减脂配额').first()).toBeVisible()
})
