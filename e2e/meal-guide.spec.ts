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
    ...extra,
  }
}

async function seedState(page: Page, state: unknown) {
  await page.addInitScript(([key, s]) => {
    localStorage.setItem(key, JSON.stringify(s))
  }, [STATE_KEY, state])
}

test('折叠时只见摘要；展开早饭可见推荐选择', async ({ page }) => {
  await seedState(page, baseState())
  await page.goto('/')
  await waitForHome(page)

  await expect(page.getByText('早餐同时建立碳水、蛋白质和基础脂肪来源。')).toBeVisible()
  await expect(page.getByLabel('展开早饭指南')).toBeVisible()
  await expect(page.getByText('推荐选择')).toHaveCount(0)
  await expect(page.getByText('注意事项')).toHaveCount(0)

  await page.getByLabel('展开早饭指南').click()
  await expect(page.getByText('推荐选择')).toBeVisible()
  await expect(page.getByText('主食任选：米饭/粥、馒头、切片面包、燕麦、薯类')).toBeVisible()
  await expect(page.getByText('注意事项')).toBeVisible()
  await expect(page.getByText('鸡蛋可以水煮、做茶叶蛋或鸡蛋羹，但不能用油煎蛋替代。')).toBeVisible()
  await expect(page.getByLabel('收起早饭指南')).toBeVisible()
  await expect(page.getByLabel('展开午饭指南')).toBeVisible()
})

test('练后注意事项含置换规则，没有单独替换规则标题', async ({ page }) => {
  await seedState(page, baseState())
  await page.goto('/')
  await waitForHome(page)

  await page.getByLabel('展开晚饭 · 练后指南').click()
  await expect(page.getByText(/水果必须置换主食/)).toBeVisible()
  await expect(page.getByText('替换规则')).toHaveCount(0)
})

test('键盘 Enter 也能展开早饭指南', async ({ page }) => {
  await seedState(page, baseState())
  await page.goto('/')
  await waitForHome(page)

  await page.getByLabel('展开早饭指南').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('推荐选择')).toBeVisible()
})

test('从早饭进入加餐后可见本餐推荐', async ({ page }) => {
  await seedState(page, baseState())
  await page.goto('/')
  await waitForHome(page)

  await page.getByLabel('在早饭添加食物').click()
  await expect(page).toHaveURL(/add-food/)
  await expect(page.getByText(/本餐推荐/)).toBeVisible()
})


