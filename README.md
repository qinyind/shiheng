# 食衡 Meal Meter v2

面向手机端优先的个人/小圈子高精度中式饮食与自适应营养记录应用。采用同域 **PWA（React 19 + Vite 6 + Tailwind v4）+ 纯 TypeScript 科学营养领域层 + Fastify 5 / PostgreSQL 17 后端**架构，支持离线缓存、高精度中式算餐、周排班与聚餐蓄水、AI 食谱与毛重采买清单、高德 `poi_id` 附近找店与常去好店沉淀、20 日 EMA 趋势体重、动态 TDEE 校准及跨周隐形漏洞复盘。

## 核心能力

- **高精度中式算餐与生熟隔离**：内置 8 种食物物理状态强制隔离、Bognár/USDA 48 条生熟得率表、4 档二维吸油矩阵（含「过水去油 × 0.65」）、三道物理自检门与 GB 28050 营养标签 kJ/kcal 自动换算拦截。
- **今日 / 助手 / 趋势三栏架构**（底栏严格三栏 + 独立悬浮 `+` 按钮）：
  - **今日与周计划（`/plan`）**：热量与三大营养素进度环、力训日/休息日切换、单行情境建议、悬浮 `+` 快捷记录；顶部「周计划」入口支持 7 天排班、一句话改排班（先预览后确认写库）、符合 IOC 2023 安全底线的聚餐提前蓄水（单日上限 `≤ min(18%, 350 kcal)`，与今日预算实时联动），以及 AI 周食谱生成与按可食部 `ediblePct` 折算的毛重采买清单。
  - **助手**：拍照 / 一句话 / 按住说话语音（`≤ 512KB / ≤ 30s`，返回可编辑听写原文，上游不支持时优雅降级为输入法听写）算餐、四档油量与过水实时重算、折叠成分折算依据抽屉；「此刻吃什么」提供冰箱凑一顿 / 拍菜单点菜 / 快捷外食 / **附近找店**四流推荐（高德 `poi_id` 周边探索 + 常去好店白名单与实测菜一键复点记账）。所有写库均需用户显式确认。
  - **趋势、复盘与恢复**：20 日 EMA 平滑趋势体重、14 天动态 TDEE 熔断护栏、低压力「本周节奏与发现」（默认 `5/7` 天弹性达标与满 14 天解锁的 4 类确定性跨周模式发现）、好店白名单管理、饮食记忆编辑，以及确定性聚餐恢复方案。
- **视觉模型分流与低打扰提醒**：配置 `AI_VISION_*` 时含图请求自动分流至视觉模型；支持 Web Push 低打扰餐次提醒。
- **私有账号体系**：仅通过后端 CLI 创建账号（`node:crypto` 内置 `scrypt` 加盐哈希），不开放公开自助注册，全部业务表强制按 `user_id` 隔离。

## 技术栈

| 层       | 技术                                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 前端 PWA | `apps/web`（React 19、TypeScript、Vite 6、Tailwind CSS v4、TanStack Query、Vaul、vite-plugin-pwa / Workbox、Capacitor 7 配置） |
| 领域逻辑 | `packages/domain`（`@diet/domain`，纯 TS + Zod v4 + `node:test`，含 189 条中式/USDA 种子食物库）                               |
| 后端服务 | `services/server`（Fastify 5 + Drizzle ORM + PostgreSQL 17，独立 `package-lock.json` 与 Docker 部署）                          |
| 测试     | `node:test`（domain & server）、Vitest + Testing Library（web）、Playwright（Web PWA 冒烟）                                    |

## 项目结构

```text
apps/web/              # React 19 + Vite 6 移动优先 PWA（Capacitor 7 就绪）
packages/domain/       # 共享科学营养与数学领域层（含 data/canonical-foods-seed.json）
services/server/       # Fastify 5 + PostgreSQL 17 API、SSE 助手与低打扰提醒调度
scripts/               # 多源食物库 ETL 脚本（import-food-catalog.mjs）
e2e/                   # Playwright Web PWA 端到端冒烟测试
.github/workflows/     # GitHub Actions CI（domain / server / web / lint / e2e）
```

## 快速开始

### 1. 安装依赖

```bash
npm install
npm --prefix services/server install
```

### 2. 启动后端并创建账号

参考 `services/server/README.md` 与 `services/server/.env.example` 配置 `services/server/.env`，启动 PostgreSQL 与 API 服务，然后使用 CLI 创建个人账号：

- **可选环境变量（Phase 2）**：
  - `AI_VISION_BASE_URL` / `AI_VISION_API_KEY` / `AI_VISION_MODEL`：可选视觉模型分流配置，未配置时复用主 `AI_*` 模型（纯文本主模型收到图片时返回明确指引）。语音解析 `POST /api/v1/assistant/parse-audio` 复用主多模态 `AI_*` 模型，不支持 `input_audio` 时优雅返回 `422 { fallback: "dictation" }` 引导改用输入法听写。
  - `AMAP_API_KEY`（及 `AMAP_MAX_QPS=2`、`AMAP_CACHE_TTL_HOURS=24`）：可选高德 Web 服务密钥，**仅后端持有、绝不下发前端**；未配置时「附近找店」仍可按 GPS 距离展示已存好店白名单。

```bash
npm --prefix services/server run user:create -- --username alice --password "your-strong-password" --name "Alice"
```

本地开发启动后端（默认监听 `8080`）：

```bash
npm --prefix services/server run dev
```

### 3. 启动前端 PWA

```bash
npm run dev        # 启动 Vite 开发服务器（http://127.0.0.1:5173，/api 代理至 127.0.0.1:8080）
npm run build      # 构建生产 PWA 静态产物至 apps/web/dist/
npm run start      # 启动本地静态预览（http://127.0.0.1:4173）
```

## 测试与校验

```bash
npm test               # 运行 packages/domain 领域层单测与覆盖率（等同 npm run test:domain）
npm run test:server    # 运行服务端测试（内置内存 repository，无需 Postgres）
npm run test:web       # 运行 apps/web TypeScript 类型检查 + Vitest 单测
npm run build          # 构建前端 PWA 生产产物
npm run test:all       # 依次执行 test:domain、test:server、test:web、build
npm run lint           # 全仓 ESLint 检查
npm run test:e2e       # Playwright 390×884 移动视口 Web PWA 冒烟测试
```

## 部署与文档

- 服务端部署与反代配置见 `services/server/README.md` 与 `services/server/reverse-proxy/README.md`
- 视觉与交互设计规范见 `DESIGN.md`

## License

[MIT](./LICENSE)
