import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

// ============================================================================
// F0-08 数据权利 (/data-rights) Web E2E：
// - AI 知情同意（验收③）
// - 导出 JSON → 导入恢复 roundtrip（验收②）
// - 撤销设备 / 删除本机与服务端数据 / 清除 AI 缓存（验收① 三操作可区分 + ④）
//
// - 不起真实后端：page.route('**/v1/**') 桩掉所有 /v1/* 请求。
// - 生产构建 __DEV__=false，serverClient 只放行 https；桩服务器一律 https://server.test。
// - CORS：Authorization + JSON body 跨域请求先发 OPTIONS 预检，桩必须应答且 Access-Control-
//   Allow-Methods 必须含 DELETE（浏览器处理 DELETE 请求需要它放行），否则被浏览器拦截。
// - seedPaired 用 addInitScript，每次文档加载（goto/reload）都会重跑并覆盖三键；
//   因此本 spec 内配对类断言走 SPA 导航（tab 点击 / router.push modal），不 reload。
// ============================================================================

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
const TOKEN_KEY = 'meal-meter-device-token'
const SERVER_URL_KEY = 'meal-meter-server-url'
const AI_CONSENT_KEY = 'meal-meter-ai-consent-v1'

const SERVER_URL = 'https://server.test'
const TOKEN = 'test-token-abc123'

// 本地当天（与浏览器同机时区）。
function todayKey(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function emptyState() {
  return {
    profile: DEFAULT_PROFILE,
    entries: [],
    customFoods: [],
    dayTypes: { [todayKey()]: 'training' },
    deletedEntryIDs: [],
    deletedFoodIDs: [],
  }
}

// 熟米饭 100g（lunch，当天）——多个验收共用的本地条目。
function riceState(extraEntries: unknown[] = [], extra: Record<string, unknown> = {}) {
  return {
    profile: DEFAULT_PROFILE,
    entries: [
      { id: 'local-rice', dateKey: todayKey(), mealID: 'lunch', foodName: '熟米饭', grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } },
      ...extraEntries,
    ],
    customFoods: [],
    dayTypes: { [todayKey()]: 'training' },
    deletedEntryIDs: [],
    deletedFoodIDs: [],
    ...extra,
  }
}

// 在应用 hydration 前种入已配对状态（SavedState + token + serverURL 三键）。
async function seedPaired(page: Page, state: unknown) {
  await page.addInitScript(
    ([stateKey, tokenKey, urlKey, s, token, url]) => {
      localStorage.setItem(stateKey, JSON.stringify(s))
      localStorage.setItem(tokenKey, token)
      localStorage.setItem(urlKey, url)
    },
    [STATE_KEY, TOKEN_KEY, SERVER_URL_KEY, state, TOKEN, SERVER_URL],
  )
}

async function gotoHome(page: Page) {
  await page.goto('/')
  await expect(page.getByText('食衡').first()).toBeVisible()
}

// 首页 → 我的 tab → 数据与隐私 卡片 → data-rights 模态屏。
async function gotoDataRights(page: Page) {
  await page.getByRole('tab', { name: '我的' }).click()
  await page.getByLabel('数据与隐私').click()
  await expect(page.getByText('你可以导出、恢复、查看或删除自己的数据。').first()).toBeVisible()
}

// ---- /v1/* 桩服务（含 F0-08 新端点）----

type Call = { method: string; path: string }

type StubOptions = {
  devices?: Array<{ id: string; deviceName: string; createdAt: string; lastUsedAt: string; current: boolean }>
  analysesCleared?: number
  estimate?: unknown // /v1/ai/analyze-food 的 estimate
  onRequest?: (method: string, path: string) => void
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  }
}

async function stubServer(page: Page, opts: StubOptions = {}) {
  await page.route('**/v1/**', async (route) => {
    const request = route.request()
    const method = request.method()
    const path = new URL(request.url()).pathname
    opts.onRequest?.(method, path)

    const json = async (data: unknown, status = 200) => {
      await route.fulfill({ status, contentType: 'application/json', headers: corsHeaders(), body: JSON.stringify(data) })
    }

    // 预检：带 Authorization / JSON body 的跨域请求都先发 OPTIONS。
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders(), body: '' })
      return
    }
    if (path.endsWith('/v1/auth/pair')) return json({ token: TOKEN })
    if (path.endsWith('/v1/sync')) {
      if (method === 'GET') return json({ version: 1, state: null, updatedAt: null })
      if (method === 'PUT') return json({ version: 2, state: null, updatedAt: null })
    }
    if (path.endsWith('/v1/ai/status')) {
      return json({ configured: true, remaining: 7, dailyLimit: 8 })
    }
    if (path.endsWith('/v1/ai/analyze-food')) {
      if (!opts.estimate) return json({ error: 'estimate not stubbed' }, 500)
      return json({ estimate: opts.estimate, quota: { remaining: 6 } })
    }
    if (path.endsWith('/v1/devices') && method === 'GET') {
      return json({ devices: opts.devices ?? [] })
    }
    const revokeMatch = path.match(/\/v1\/devices\/([^/]+)\/revoke$/)
    if (revokeMatch && method === 'POST') {
      return json({ ok: true, revoked: true })
    }
    if (path.endsWith('/v1/data') && method === 'DELETE') {
      return json({ ok: true, deleted: { states: 1, analyses: 2, usage: 5, devicesRevoked: 1 } })
    }
    if (path.endsWith('/v1/ai/cache') && method === 'DELETE') {
      return json({ ok: true, analysesCleared: opts.analysesCleared ?? 3 })
    }
    return json({ error: `unhandled ${method} ${path}` }, 404)
  })
}

const TWO_DEVICES = [
  { id: 'dev-current', deviceName: 'iPhone', createdAt: '2026-07-01', lastUsedAt: '2026-08-16', current: true },
  { id: 'dev-old', deviceName: 'iPad', createdAt: '2026-06-01', lastUsedAt: '2026-07-30', current: false },
]

// ---------------------------------------------------------------------------
// 1. AI 知情同意（验收③）：未同意不发任何 AI 请求
// ---------------------------------------------------------------------------
test('AI 同意：未同意点「开始 AI 计算」不发请求；同意后 analyze 发出并展示估计', async ({ page }) => {
  await seedPaired(page, emptyState())

  const calls: Call[] = []
  const estimate = {
    name: '清炒虾仁',
    grams: 200,
    carbs: 4,
    protein: 26,
    fat: 1.2,
    kcal: 129,
    confidence: 'high',
    note: '估算含少量油',
    ingredients: [
      { name: '鲜虾仁', grams: 120, carbs: 1, protein: 24, fat: 1, kcal: 109 },
      { name: '芦笋', grams: 80, carbs: 3, protein: 2, fat: 0.2, kcal: 20 },
    ],
  }
  await stubServer(page, { estimate, onRequest: (method, path) => calls.push({ method, path }) })

  await gotoHome(page)
  await page.getByText(/AI 识餐/).click()
  await expect(page.getByText('说出来，或拍下来').first()).toBeVisible()

  // 同意 Modal 出现
  await expect(page.getByText('使用 AI 识餐前，请确认').first()).toBeVisible()

  // 未同意：同意 Modal 已自动弹出（门控即弹窗）。点「开始 AI 计算」会被弹窗盖住，
  // 无需也不能在此直接点；只要 analyze 未被调用即证明被门控。
  expect(calls.filter((c) => c.path.endsWith('/v1/ai/analyze-food')).length).toBe(0)

  // 同意 → 偏好落盘
  await page.getByText('同意并继续').click()
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), AI_CONSENT_KEY)).toBe('1')

  // 填描述 → 开始 → analyze 发出 + estimate 展示
  await page.getByPlaceholder(/例如：/).fill('清炒虾仁 200g，用了约 8g 油')
  await page.getByText('开始 AI 计算').click()
  await expect.poll(() => calls.some((c) => c.method === 'POST' && c.path.endsWith('/v1/ai/analyze-food'))).toBe(true)
  await expect(page.getByText(/清炒虾仁 · 2 种基础食材/).first()).toBeVisible()
  await expect(page.getByText('置信度较高').first()).toBeVisible()
})

// ---------------------------------------------------------------------------
// 2. 导出 → 导入 roundtrip（验收②）：导出文件能再导入、恢复条目
// ---------------------------------------------------------------------------
test('导出→导入 roundtrip：导出 JSON 经导入 UI 恢复熟米饭条目', async ({ page }) => {
  await seedPaired(page, riceState())
  await stubServer(page, {})

  await gotoHome(page)
  await expect(page.getByText('熟米饭', { exact: true }).first()).toBeVisible()
  await gotoDataRights(page)

  // 1) 导出：捕获真实下载的 .json 文件（handleExport 用 <a download> 触发浏览器下载）
  const downloadPromise = page.waitForEvent('download')
  await page.getByLabel('导出备份').click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('meal-meter-backup.json')
  const tempPath = await download.path()
  expect(tempPath).not.toBeNull()
  const exported = readFileSync(tempPath as string, 'utf8')
  expect(JSON.parse(exported).entries.map((e: { foodName: string }) => e.foodName)).toContain('熟米饭')

  // 2) 用应用自己的「删除全部数据」清空本机（写盘/配对都被重置），制造导入前的空态。
  //    不走 reload：addInitScript 会在每次文档加载重跑并重灌 seed 的熟米饭，无法得到空态。
  await page.getByLabel('打开删除确认').click()
  await page.getByLabel('删除全部数据').click()

  // 清空后回到未配对空态（本 spec 用 SPA 导航，seed 不会重跑）
  await expect(page.getByText('数据与隐私').first()).toBeVisible() // 返回 profile
  await gotoDataRights(page)
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), STATE_KEY)).toBeNull()

  // 3) 把导出的 JSON 经导入 UI 写回 → 覆盖并导入
  await page.getByLabel('导入内容').fill(exported)
  await page.getByLabel('导入恢复').click()
  await page.getByText('覆盖并导入').click()
  await expect(page.getByText('导入成功').first()).toBeVisible()

  // 4) 关掉 data-rights 模态屏（其遮罩盖住底部 tab 栏，须先返回 profile 再点今日 tab）。
  //    expo-router 模态顶栏有返回链接 "(tabs) back" → 回到 /（tabs）。
  await page.getByRole('link', { name: /back/i }).click()
  await expect(page.getByText('覆盖当前备份')).toHaveCount(0) // 导入确认 Modal 已关闭

  // 5) 回今日：熟米饭条目恢复 + localStorage STATE_KEY 含它
  await page.getByRole('tab', { name: '今日' }).click()
  await expect(page.getByText('食衡').first()).toBeVisible()
  await expect(page.getByText('熟米饭', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('100g', { exact: true }).first()).toBeVisible()
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}').entries.map((e: { foodName: string }) => e.foodName), STATE_KEY)).toContain('熟米饭')
})

// ---------------------------------------------------------------------------
// 3. 撤销设备（验收① 撤销 distinct）：只撤销非当前设备，POST revoke
// ---------------------------------------------------------------------------
test('撤销设备：刷新列表 → 非当前设备可撤销、当前不可 → 撤销发 POST revoke', async ({ page }) => {
  await seedPaired(page, emptyState())

  const calls: Call[] = []
  await stubServer(page, { devices: TWO_DEVICES, onRequest: (method, path) => calls.push({ method, path }) })

  await gotoHome(page)
  await gotoDataRights(page)

  // 刷新设备列表 → 两行
  await page.getByLabel('刷新设备列表').click()
  await expect.poll(() => calls.some((c) => c.method === 'GET' && c.path.endsWith('/v1/devices'))).toBe(true)
  await expect(page.getByText('iPhone · 当前设备').first()).toBeVisible()
  await expect(page.getByText(/^iPad$/).first()).toBeVisible()

  // 当前设备撤销按钮禁用；非当前设备可撤销
  await expect(page.getByLabel('撤销设备 iPhone')).toBeDisabled()
  await expect(page.getByLabel('撤销设备 iPad')).toBeEnabled()

  // 撤销非当前设备（revoke 无二次确认，按下即发）
  await page.getByLabel('撤销设备 iPad').click()
  await expect.poll(() => calls.some((c) => c.method === 'POST' && c.path.includes('/v1/devices/dev-old/revoke'))).toBe(true)
  await expect(page.getByText('已撤销设备').first()).toBeVisible()
})

// ---------------------------------------------------------------------------
// 4. 删除本机与服务器数据（验收④ + ①删除 distinct）
// ---------------------------------------------------------------------------
test('删除全部数据：确认后发 DELETE /v1/data，三键清空、回到未配对空态', async ({ page }) => {
  await seedPaired(page, riceState())

  const calls: Call[] = []
  await stubServer(page, { onRequest: (method, path) => calls.push({ method, path }) })

  await gotoHome(page)
  await expect(page.getByText('熟米饭', { exact: true }).first()).toBeVisible()
  await gotoDataRights(page)

  // 打开删除确认 → ConfirmModal → 删除全部数据
  await page.getByLabel('打开删除确认').click()
  await expect(page.getByText(/将删除本机全部记录/).first()).toBeVisible()
  await page.getByLabel('删除全部数据').click()

  // DELETE /v1/data 已发出
  await expect.poll(() => calls.some((c) => c.method === 'DELETE' && c.path.endsWith('/v1/data'))).toBe(true)

  // 三键清空
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), STATE_KEY)).toBeNull()
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY)).toBeNull()
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), SERVER_URL_KEY)).toBeNull()

  // 回到未配对空首页：条目消失 + 状态为「已保存在当前设备」
  await page.getByRole('tab', { name: '今日' }).click()
  await expect(page.getByText('食衡').first()).toBeVisible()
  await expect(page.getByText('熟米饭', { exact: true })).toHaveCount(0)
  await expect(page.getByText('已保存在当前设备').first()).toBeVisible()
})

// ---------------------------------------------------------------------------
// 5. 清除 AI 缓存（① distinct + data-rights）
// ---------------------------------------------------------------------------
test('清除 AI 缓存：确认后发 DELETE /v1/ai/cache 并显示条数反馈', async ({ page }) => {
  await seedPaired(page, emptyState())

  const calls: Call[] = []
  await stubServer(page, { analysesCleared: 3, onRequest: (method, path) => calls.push({ method, path }) })

  await gotoHome(page)
  await gotoDataRights(page)

  // 打开清除缓存确认 → ConfirmModal → 清除缓存
  await expect(page.getByLabel('打开清除缓存确认')).toBeEnabled()
  await page.getByLabel('打开清除缓存确认').click()
  await expect(page.getByText('将清除服务器上的营养估算缓存').first()).toBeVisible()
  await page.getByLabel('清除缓存', { exact: true }).click()

  await expect.poll(() => calls.some((c) => c.method === 'DELETE' && c.path.endsWith('/v1/ai/cache'))).toBe(true)
  await expect(page.getByText('已清除 3 条识别缓存').first()).toBeVisible()
})

// ---------------------------------------------------------------------------
// 6. 三操作可区分（验收①）：撤销 / 删除 / 清缓存 命中三个不同端点
// ---------------------------------------------------------------------------
test('三破坏性操作可区分：撤销→POST revoke、删除→DELETE /v1/data、清缓存→DELETE /v1/ai/cache', async ({ page }) => {
  await seedPaired(page, emptyState())

  const calls: Call[] = []
  await stubServer(page, { devices: TWO_DEVICES, onRequest: (method, path) => calls.push({ method, path }) })

  await gotoHome(page)
  await gotoDataRights(page)

  // ① 清除缓存：走确认 Modal，按钮确认文本「清除缓存」
  await page.getByLabel('打开清除缓存确认').click()
  await page.getByLabel('清除缓存', { exact: true }).click()
  await expect.poll(() => calls.some((c) => c.method === 'DELETE' && c.path.endsWith('/v1/ai/cache'))).toBe(true)

  // ② 撤销设备：无确认 Modal，直接 POST /v1/devices/:id/revoke
  await page.getByLabel('刷新设备列表').click()
  await page.getByLabel('撤销设备 iPad').click()
  await expect.poll(() => calls.some((c) => c.method === 'POST' && c.path.includes('/v1/devices/dev-old/revoke'))).toBe(true)

  // ③ 删除全部数据：走确认 Modal，按钮确认文本「删除全部数据」
  await page.getByLabel('打开删除确认').click()
  await page.getByLabel('删除全部数据').click()
  await expect.poll(() => calls.some((c) => c.method === 'DELETE' && c.path.endsWith('/v1/data'))).toBe(true)

  // 三个端点都被命中且彼此不同
  const hit = calls.filter((c) =>
    c.path.endsWith('/v1/ai/cache') || c.path.includes('/v1/devices/dev-old/revoke') || c.path.endsWith('/v1/data'),
  )
  const signatures = [...new Set(hit.map((c) => `${c.method} ${c.path}`))]
  expect(signatures.sort()).toEqual([
    'DELETE /v1/ai/cache',
    'DELETE /v1/data',
    'POST /v1/devices/dev-old/revoke',
  ])
})
