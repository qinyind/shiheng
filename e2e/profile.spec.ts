import { test, expect, type Page } from '@playwright/test'
import { confirmedToday, waitForHome } from './helpers'

// ============================================================================
// 我的页（profile）草稿表单 Web E2E：输入暂存、行内校验、保存落盘、离开守卫。
//
// - 未配对流程（不 stub 服务器）：seed 只种 STATE_KEY，无 token/serverURL → 不触发同步。
// - 离开守卫用自定义 Modal（RNW 的 Alert.alert 是空实现，Web 上弹不出任何东西），
//   因此弹窗是真实 DOM，Playwright 可直接点击「放弃修改」。
// - 日期相对断言，不写死绝对日期。
// ============================================================================

// 与 packages/domain DEFAULT_PROFILE 一致。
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

function emptyState() {
  return {
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: confirmedToday(),
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  }
}

// 应用 hydration 前把 SavedState 种进 localStorage（unpaired）。
async function seedState(page: Page) {
  await page.addInitScript(([key, s]) => {
    localStorage.setItem(key, JSON.stringify(s))
  }, [STATE_KEY, emptyState()])
}

async function gotoProfile(page: Page) {
  await page.goto('/')
  await waitForHome(page)
  await page.getByRole('tab', { name: '我的' }).click()
  await expect(page.getByRole('textbox', { name: '体重', exact: true })).toBeVisible()
}

async function storedProfile(page: Page) {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}').profile, STATE_KEY)
}

// ---------------------------------------------------------------------------
// 1. 草稿编辑不落盘；点保存后 profile 更新到 localStorage
// ---------------------------------------------------------------------------
test('草稿编辑不落盘；点保存后体重更新到 localStorage', async ({ page }) => {
  await seedState(page)
  await gotoProfile(page)
  await expect(page.getByRole('textbox', { name: '体重', exact: true })).toHaveValue('73')

  // 编辑草稿：未保存 pill 出现、保存可用
  await page.getByRole('textbox', { name: '体重', exact: true }).fill('75')
  await expect(page.getByLabel('未保存')).toBeVisible()
  await expect(page.getByLabel('保存修改')).toBeEnabled()

  // 关键断言：敲键不落盘，localStorage 仍是旧体重 73
  const before = await storedProfile(page)
  expect(before.weight).toBe(73)

  // 点保存 → pill 消失、输入回正、localStorage 异步写盘为 75
  await page.getByLabel('保存修改').click()
  await expect(page.getByLabel('未保存')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '体重', exact: true })).toHaveValue('75')
  await expect.poll(async () => (await storedProfile(page)).weight).toBe(75)
})

// ---------------------------------------------------------------------------
// 2. 越界值行内错误 + 保存禁用；改回合法值恢复
// ---------------------------------------------------------------------------
test('越界体重显示行内错误并禁用保存；改回合法值恢复', async ({ page }) => {
  await gotoProfile(page)

  await page.getByRole('textbox', { name: '体重', exact: true }).fill('5')
  await expect(page.getByText('有效范围 30–300kg')).toBeVisible()
  await expect(page.getByLabel('保存修改')).toBeDisabled()

  await page.getByRole('textbox', { name: '体重', exact: true }).fill('75')
  await expect(page.getByText('有效范围 30–300kg')).toHaveCount(0)
  await expect(page.getByLabel('保存修改')).toBeEnabled()
})

// ---------------------------------------------------------------------------
// 3. 离开守卫：脏草稿切 tab 弹确认；放弃修改 → 落今日页、修改不落盘
// ---------------------------------------------------------------------------
test('脏草稿切 tab：确认弹窗 → 放弃修改 → 落在今日页、修改不落盘', async ({ page }) => {
  await seedState(page)
  await gotoProfile(page)
  await page.getByRole('textbox', { name: '体重', exact: true }).fill('75')
  await expect(page.getByLabel('未保存')).toBeVisible()

  // 点「今日」tab → 守卫拦截，弹确认，仍停在我的页
  await page.getByRole('tab', { name: '今日' }).click()
  await expect(page.getByText('未保存的修改')).toBeVisible()
  await expect(page.getByRole('textbox', { name: '体重', exact: true })).toHaveValue('75')

  // 放弃修改 → 单跳离开到今日页
  await page.getByText('放弃修改').click()
  await expect(page.getByText('食衡').first()).toBeVisible()

  // 放弃 = 草稿丢弃，localStorage 未被触碰
  const profile = await storedProfile(page)
  expect(profile.weight).toBe(73)
})
