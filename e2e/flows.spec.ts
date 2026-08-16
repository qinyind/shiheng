import { test, expect, type Page } from '@playwright/test'
import { targetsFor } from '@diet/domain'

// ============================================================================
// 食衡 Web 关键流程 E2E（跑在真实静态产物 apps/expo/dist，经 webServer 托管）
// - 定位策略：Pressable 在 react-native-web 下渲染成无 role 的 div，
//   带 accessibilityLabel 的用 getByLabel，纯文本按钮用 getByText。
//   底部 tab 有 role="tab"，可用 getByRole('tab', …)。
// - 每个 test 独立 context（Playwright 默认隔离 localStorage）。
// - 日期一律相对断言，不写死绝对日期。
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

// 本地当天（与浏览器同机时区）。
function todayKey(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

// "2026-08-08" → "8月8日"（history 行日期 formatDate().split(' ')[0]）。
function monthDay(dateKey: string): string {
  const [, m, d] = dateKey.split('-').map(Number)
  return `${m}月${d}日`
}

// 在应用 hydration 前把 SavedState 种进 localStorage。
// 注意：addInitScript 会把函数序列化到浏览器执行，外层闭包变量不会带上，
// 因此 STORE 键与状态都必须作为 arg 传入。
async function seedState(page: Page, state: unknown) {
  await page.addInitScript(([key, s]) => {
    localStorage.setItem(key, JSON.stringify(s))
  }, [STATE_KEY, state])
}

async function gotoHome(page: Page) {
  await page.goto('/')
  await expect(page.getByText('食衡').first()).toBeVisible()
}

// 走完整 UI 加餐流程：在「午饭」添加 100g 熟米饭。
async function addLunchRice(page: Page) {
  await page.getByLabel('在午饭添加食物').click()
  await expect(page.getByText('本餐推荐：').first()).toBeVisible()
  await page.getByText('熟米饭', { exact: true }).click()
  await page.getByLabel('克数').fill('100')
  await page.getByText('添加', { exact: true }).click()
  // 回到首页
  await expect(page.getByText('食衡').first()).toBeVisible()
}

// ---------------------------------------------------------------------------
// 1. 首页渲染默认数据
// ---------------------------------------------------------------------------
test('首页渲染默认数据（1738 kcal / 108g 蛋白 / 力训日）', async ({ page }) => {
  await gotoHome(page)

  // hero 快捷数据（体重/BMI 已按精简需求移除，只保留 kcal + 蛋白质）
  await expect(page.getByText('1738', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('108', { exact: true }).first()).toBeVisible()

  // 默认力训日：汇总卡标题 + 方案标题
  await expect(page.getByText('力训日 · 减脂配额').first()).toBeVisible()
  await expect(page.getByText(/5 减脂/).first()).toBeVisible()
})

// ---------------------------------------------------------------------------
// 2. 日期导航
// ---------------------------------------------------------------------------
test('日期导航：左右箭头相对切换日期', async ({ page }) => {
  await gotoHome(page)

  const dateLabel = page.getByText(/月\d+日 周/)
  const before = (await dateLabel.textContent()) ?? ''
  expect(before).not.toBe('')

  // 后一天 → 日期变化
  await page.getByLabel('后一天').click()
  await expect(dateLabel).not.toHaveText(before)
  const afterNext = (await dateLabel.textContent()) ?? ''
  expect(afterNext).not.toBe(before)

  // 前一天 → 回到原日期；再点前一天 → 又变化
  await page.getByLabel('前一天').click()
  await expect(dateLabel).toHaveText(before)
  await page.getByLabel('前一天').click()
  await expect(dateLabel).not.toHaveText(before)
})

// ---------------------------------------------------------------------------
// 3. 加餐流程
// ---------------------------------------------------------------------------
test('加餐：选食物+克数保存，条目出现且当日 kcal 汇总更新', async ({ page }) => {
  await gotoHome(page)

  // 打开午饭加餐屏（路由 /add-food?mealID=lunch）
  await page.getByLabel('在午饭添加食物').click()
  await expect(page.getByText('本餐推荐：').first()).toBeVisible()
  expect(page.url()).toContain('/add-food')

  // 选食物（熟米饭）并设克数
  await page.getByText('熟米饭', { exact: true }).click()
  await page.getByLabel('克数').fill('100')
  await page.getByText('添加', { exact: true }).click()

  // 回到首页：条目出现，当日 kcal 汇总更新（133 kcal）
  await expect(page.getByText('食衡').first()).toBeVisible()
  await expect(page.getByText('熟米饭', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('100g', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('133', { exact: true }).first()).toBeVisible()
})

// ---------------------------------------------------------------------------
// 4. 训练日切换
// ---------------------------------------------------------------------------
test('训练日切换：切到休息日后计划标题与目标变化', async ({ page }) => {
  await gotoHome(page)

  // 默认力训日
  await expect(page.getByText('力训日 · 减脂配额').first()).toBeVisible()

  // 切到休息日
  await page.getByText('休息日', { exact: true }).click()

  await expect(page.getByText('休息日 · 减脂配额').first()).toBeVisible()
  await expect(page.getByText('今天是休息日').first()).toBeVisible()
  // 休息日 kcal 目标（1642）更新
  await expect(page.getByText('1642', { exact: true }).first()).toBeVisible()

  // 切回力训日
  await page.getByText('力训日', { exact: true }).click()
  await expect(page.getByText('力训日 · 减脂配额').first()).toBeVisible()
})

// ---------------------------------------------------------------------------
// 5. 历史页
// ---------------------------------------------------------------------------
test('历史页：有记录时渲染历史行', async ({ page }) => {
  const today = todayKey()
  await seedState(page, {
    profile: DEFAULT_PROFILE,
    entries: [
      { id: 'e1', dateKey: today, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } },
      { id: 'e2', dateKey: today, mealID: 'dinner', foodName: '熟鸡胸肉', grams: 150, per100: { carbs: 0, protein: 25, fat: 4, kcal: 136 } },
    ],
    customFoods: [],
    dayTypes: { [today]: 'training' },
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  })

  await gotoHome(page)
  // 确认 seed 已生效（hydration 完成后首页能见到该条目），再进历史页
  await expect(page.getByText('熟米饭', { exact: true }).first()).toBeVisible()
  await page.getByRole('tab', { name: '历史' }).click()

  // 不再显示空态
  await expect(page.getByText('还没有历史记录').first()).not.toBeVisible()
  // 当天行：日期、力训日元信息（体重已移出）、汇总 kcal 337
  await expect(page.getByText(monthDay(today), { exact: true }).first()).toBeVisible()
  await expect(page.getByText('力训日', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('337').first()).toBeVisible()
})

// ---------------------------------------------------------------------------
// 6. 数据持久化
// ---------------------------------------------------------------------------
test('数据持久化：加餐后 reload 条目仍在（localStorage）', async ({ page }) => {
  await gotoHome(page)
  await addLunchRice(page)

  // 已写入 localStorage
  const stored = await page.evaluate((key) => localStorage.getItem(key), STATE_KEY)
  expect(stored).toContain('熟米饭')

  // reload 后条目仍在
  await page.reload()
  await expect(page.getByText('食衡').first()).toBeVisible()
  await expect(page.getByText('熟米饭', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('100g', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('133', { exact: true }).first()).toBeVisible()
})

// ---------------------------------------------------------------------------
// 7. 回归：切换方案后 pre 条目不被迁移改写
// ---------------------------------------------------------------------------

// F0-05：默认方案训练日冻结的目标值，直接由 targetsFor 计算（与产品行为保持同步，避免手抄漂移）。
const FROZEN_TRAINING = targetsFor(DEFAULT_PROFILE, 'training')

// ---------------------------------------------------------------------------
// 8. F0-05 历史冻结：有快照天显示当时方案，旧数据天标记按当前方案重算
// ---------------------------------------------------------------------------
test('历史冻结：有快照天显示快照方案，旧数据天标记按当前方案重算', async ({ page }) => {
  const today = todayKey()
  const past = '2026-08-01'
  await seedState(page, {
    profile: DEFAULT_PROFILE,
    entries: [
      { id: 'e-past', dateKey: past, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } },
      { id: 'e-today', dateKey: today, mealID: 'lunch', foodName: '熟鸡胸肉', grams: 150, per100: { carbs: 0, protein: 25, fat: 4, kcal: 136 } },
    ],
    customFoods: [],
    dayTypes: { [past]: 'training', [today]: 'training' },
    dayTargets: {
      [past]: { dayType: 'training', target: FROZEN_TRAINING, planLabel: '5 减脂 · 晚饭前训练', weight: 73 },
    },
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  })

  await gotoHome(page)
  // 今日页只显示今天的条目（熟鸡胸肉）；过去天的熟米饭只出现在历史页。
  await expect(page.getByText('熟鸡胸肉', { exact: true }).first()).toBeVisible()
  await page.getByRole('tab', { name: '历史' }).click()

  // 有快照的天：显示当时采用的方案 label
  await expect(page.getByText('5 减脂 · 晚饭前训练').first()).toBeVisible()
  // 无快照的天（today）：恰好一条「按当前方案重算」标记
  await expect(page.getByText('按当前方案重算')).toHaveCount(1)
})

// ---------------------------------------------------------------------------
// 9. F0-05 验收1：冻结天改体重后今日目标不变
// ---------------------------------------------------------------------------
test('验收1：冻结天改体重后今日目标不变', async ({ page }) => {
  const today = todayKey()
  await seedState(page, {
    profile: DEFAULT_PROFILE,
    entries: [
      { id: 'e1', dateKey: today, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } },
    ],
    customFoods: [],
    dayTypes: { [today]: 'training' },
    dayTargets: {
      [today]: { dayType: 'training', target: FROZEN_TRAINING, planLabel: '5 减脂 · 晚饭前训练', weight: 73 },
    },
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  })

  await gotoHome(page)
  // 冻结目标 1738 kcal 已展示
  await expect(page.getByText('1738', { exact: true }).first()).toBeVisible()

  // 我的页把体重从 73 改为 80 并保存
  await page.getByRole('tab', { name: '我的' }).click()
  await page.getByLabel('体重').fill('80')
  await page.getByText('保存', { exact: true }).click()

  // 回今日：冻结的今日目标不变（仍是 1738，而不是按新体重重算的 ~1802）
  await page.getByRole('tab', { name: '今日' }).click()
  await expect(page.getByText('1738', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('1802', { exact: true })).toHaveCount(0)
})
test('回归：timing 变更后 pre 条目不被迁移改写（mealID 保持 pre）', async ({ page }) => {
  // 模拟：条目在旧 timing（beforeDinner 的练前餐=pre）记录，后切换为 afterDinner。
  // 旧代码的 applyState 迁移会把 pre 静默改写成 dinner；修复后必须保持 pre。
  const today = todayKey()
  await seedState(page, {
    profile: { ...DEFAULT_PROFILE, timing: 'afterDinner' },
    entries: [
      { id: 'e1', dateKey: today, mealID: 'pre', foodName: '香蕉', grams: 100, per100: { carbs: 22, protein: 1.1, fat: 0.3, kcal: 89 } },
    ],
    customFoods: [],
    dayTypes: { [today]: 'training' },
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  })

  await gotoHome(page)
  // 等 hydration 的持久化订阅把状态写回 localStorage（Web 端为同步 setItem）
  await page.waitForFunction((key) => {
    const raw = localStorage.getItem(key)
    if (!raw) return false
    try {
      const s = JSON.parse(raw)
      return Array.isArray(s.entries) && s.entries.some((e: { id: string }) => e.id === 'e1')
    } catch {
      return false
    }
  }, STATE_KEY)

  const stored = await page.evaluate((key) => localStorage.getItem(key), STATE_KEY)
  const parsed = stored ? JSON.parse(stored) : null
  expect(parsed.entries.find((e: { id: string }) => e.id === 'e1').mealID).toBe('pre')
})

// ---------------------------------------------------------------------------
// 10. F0-06 验收1：历史日期一键回今天
// ---------------------------------------------------------------------------
test('F0-06 验收1：历史日期一键回真实今天', async ({ page }) => {
  await gotoHome(page)

  const dateLabel = page.getByLabel('当前日期')
  const before = (await dateLabel.textContent()) ?? ''
  expect(before).not.toBe('')

  // 前一天 → 出现「回到今天」按钮与历史横幅
  await page.getByLabel('前一天').click()
  await expect(page.getByLabel('回到今天')).toBeVisible()
  await expect(page.getByText(/正在查看 .* 的历史/)).toBeVisible()

  // 一键回今天 → 日期复原、横幅消失
  await page.getByLabel('回到今天').click()
  await expect(dateLabel).toHaveText(before)
  await expect(page.getByText(/正在查看/)).toHaveCount(0)
})

// ---------------------------------------------------------------------------
// 11. F0-06 验收3：清空全天二次确认（取消保留，确认才清空）
// ---------------------------------------------------------------------------
test('F0-06 验收3：清空全天二次确认', async ({ page }) => {
  const today = todayKey()
  await seedState(page, {
    profile: DEFAULT_PROFILE,
    entries: [
      { id: 'e1', dateKey: today, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } },
    ],
    customFoods: [],
    dayTypes: { [today]: 'training' },
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  })

  await gotoHome(page)
  await expect(page.getByText('熟米饭', { exact: true }).first()).toBeVisible()

  // 点「清空当天」→ 确认弹窗出现（正文带条数）→ 取消保留
  await page.getByText('清空当天', { exact: true }).click()
  await expect(page.getByText(/将删除这一天的 1 条记录/)).toBeVisible()
  await page.getByText('取消', { exact: true }).click()
  await expect(page.getByText('熟米饭', { exact: true }).first()).toBeVisible()

  // 再次清空 → 确认「清空」(exact) → 条目消失
  await page.getByText('清空当天', { exact: true }).click()
  await page.getByText('清空', { exact: true }).click()
  await expect(page.getByText('熟米饭', { exact: true })).toHaveCount(0)
})

// ---------------------------------------------------------------------------
// 12. F0-06 验收3：单条删除可撤销
// ---------------------------------------------------------------------------
test('F0-06 验收3：单条删除后撤销恢复', async ({ page }) => {
  const today = todayKey()
  await seedState(page, {
    profile: DEFAULT_PROFILE,
    entries: [
      { id: 'e1', dateKey: today, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } },
    ],
    customFoods: [],
    dayTypes: { [today]: 'training' },
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  })

  await gotoHome(page)
  await expect(page.getByText('熟米饭', { exact: true }).first()).toBeVisible()

  // 删除 → 撤销条出现
  await page.getByLabel('删除熟米饭').click()
  await expect(page.getByText(/已删除 熟米饭/)).toBeVisible()

  // 撤销 → 条目回表、撤销条消失
  await page.getByLabel('撤销删除').click()
  await expect(page.getByText('熟米饭', { exact: true }).first()).toBeVisible()
  await expect(page.getByLabel('撤销删除')).toHaveCount(0)
})

// ---------------------------------------------------------------------------
// 13. F0-06 验收2：从历史进入加餐模态，明确显示记录日期
// ---------------------------------------------------------------------------
test('F0-06 验收2：历史加餐显示「记录到」日期', async ({ page }) => {
  const past = '2026-08-01'
  await seedState(page, {
    profile: DEFAULT_PROFILE,
    entries: [
      { id: 'e-past', dateKey: past, mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } },
    ],
    customFoods: [],
    dayTypes: { [past]: 'training' },
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  })

  await gotoHome(page)
  // 历史 tab 点行进入该天（setDate + 导航回今日）
  await page.getByRole('tab', { name: '历史' }).click()
  await page.getByText(monthDay(past), { exact: true }).click()

  // 回到今日 tab，已选中过去天 → 横幅可见
  await expect(page.getByText(/正在查看 8月1日 的历史/)).toBeVisible()

  // 进加餐模态 → 顶部日期上下文条明确「记录到 8月1日」
  await page.getByLabel('在午饭添加食物').click()
  await expect(page.getByText(/记录到 8月1日/)).toBeVisible()
})

// ---------------------------------------------------------------------------
// 14. F0-07 验收2：Web 删除自定义食材走跨平台确认 Modal（不再静默 no-op）
// ---------------------------------------------------------------------------
test('F0-07：Web 删除自定义食材走确认 Modal，取消保留 / 确认生效', async ({ page }) => {
  await seedState(page, {
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [{ id: 'custom-milk', name: '自制豆奶', category: '我的食材', per100: { carbs: 3, protein: 3, fat: 2, kcal: 38 } }],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  })
  await gotoHome(page)

  await page.getByRole('tab', { name: '食物' }).click()
  await expect(page.getByText('自制豆奶', { exact: true })).toBeVisible()

  // 点删除 → 确认 Modal 出现 → 取消保留
  await page.getByLabel('删除自制豆奶').click()
  await expect(page.getByText(/确定从食材库删除“自制豆奶”/)).toBeVisible()
  await page.getByText('取消', { exact: true }).click()
  await expect(page.getByText('自制豆奶', { exact: true })).toBeVisible()

  // 再次删除 → 确认 Modal 的「删除」按钮（getByRole 区分行内删除键）→ 食材消失
  await page.getByLabel('删除自制豆奶').click()
  await page.getByRole('button', { name: '删除' }).click()
  await expect(page.getByText('自制豆奶', { exact: true })).toHaveCount(0)
})

// ---------------------------------------------------------------------------
// 15. F0-07：同名自定义食物覆盖内置后，点「本餐推荐」仍能添加（不静默 no-op）
// ---------------------------------------------------------------------------
test('F0-07：同名自定义覆盖后本餐推荐仍能添加', async ({ page }) => {
  const today = todayKey()
  await seedState(page, {
    profile: DEFAULT_PROFILE,
    entries: [],
    // 「熟鸡胸肉（我的）」的 foodNameKey 去去除描述词后=「鸡胸肉」，覆盖内置 chicken。
    customFoods: [{ id: 'custom-chicken', name: '熟鸡胸肉（我的）', category: '我的食材', per100: { carbs: 0, protein: 28, fat: 3, kcal: 120 } }],
    dayTypes: {},
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  })
  await gotoHome(page)

  // 打开午饭加餐屏，点「本餐推荐：」→ selectedId 解析到自定义版 → 添加
  await page.getByLabel('在午饭添加食物').click()
  await page.getByText(/本餐推荐/).click()
  await page.getByText('添加', { exact: true }).click()

  // 回今日：条目是自定义「熟鸡胸肉（我的）」（不 no-op），kcal 用自定义 per100（120/100×129≈155）
  await expect(page.getByText('食衡').first()).toBeVisible()
  await expect(page.getByText('熟鸡胸肉（我的）', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('155', { exact: true }).first()).toBeVisible()
})

// ---------------------------------------------------------------------------
// 16. F0-07 验收1：方案切换后不可见 pre 条目可见可删
// ---------------------------------------------------------------------------
test('F0-07：方案切换后不可见 pre 条目在「未匹配餐次的记录」可见可删', async ({ page }) => {
  const today = todayKey()
  await seedState(page, {
    profile: { ...DEFAULT_PROFILE, timing: 'afterDinner' },
    entries: [
      { id: 'e-pre', dateKey: today, mealID: 'pre', foodName: '香蕉', grams: 100, per100: { carbs: 22, protein: 1.1, fat: 0.3, kcal: 89 } },
    ],
    customFoods: [],
    dayTypes: { [today]: 'training' },
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  })
  await gotoHome(page)

  // afterDinner 方案无 pre 餐次 → 「未匹配餐次的记录」区列出该条目
  await expect(page.getByText('未匹配餐次的记录')).toBeVisible()
  await expect(page.getByText('香蕉', { exact: true })).toBeVisible()

  // 可逐条删除（验收①：总量中每条记录都能找到并删除）
  await page.getByLabel('删除香蕉').click()
  await expect(page.getByText('香蕉', { exact: true })).toHaveCount(0)
  await expect(page.getByText('未匹配餐次的记录')).toHaveCount(0)
})

// ---------------------------------------------------------------------------
// 17. F0-07：切换食物重置为合理份量并显示营养预览
// ---------------------------------------------------------------------------
test('F0-07：切换食物重置克数并显示营养预览', async ({ page }) => {
  await gotoHome(page)
  await page.getByLabel('在午饭添加食物').click()

  // 初始推荐选中的食物克数是推荐值；点「西兰花」→ 重置为 150g + 营养预览（51 kcal）
  await page.getByText('西兰花', { exact: true }).click()
  await expect(page.getByLabel('克数')).toHaveValue('150')
  await expect(page.getByText('营养预览')).toBeVisible()
  await expect(page.getByText(/51 kcal · C11g P4g F1g/)).toBeVisible()
})
