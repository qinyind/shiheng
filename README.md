# 食衡 Meal Meter v2

面向手机端优先的个人/小圈子高精度中式饮食与自适应营养记录应用。采用同域 **PWA（React 19 + Vite 6 + Tailwind v4）+ 纯 TypeScript 科学营养领域层 + Fastify 5 / PostgreSQL 17 后端**架构，支持离线缓存、高精度中式算餐、20 日 EMA 趋势体重、动态 TDEE 校准与聚餐恢复计划。

## 核心能力

- **高精度中式算餐与生熟隔离**：内置 8 种食物物理状态强制隔离、Bognár/USDA 48 条生熟得率表、4 档二维吸油矩阵（含「过水去油 × 0.65」）、三道物理自检门与 GB 28050 营养标签 kJ/kcal 自动换算拦截。
- **今日 / 助手 / 趋势三栏架构**：
  - **今日**：热量与三大营养素进度环、力训日/休息日切换、单行情境建议、悬浮 `+` 快捷记录（语音/拍照、快记模板、食物库搜索、聚餐恢复）。
  - **助手**：拍照/一句话算餐、四档油量与过水实时重算、折叠成分折算依据抽屉，以及「此刻吃什么」（冰箱凑一顿 / 拍菜单点菜）双流推荐；所有写库均需用户显式确认。
  - **趋势与恢复**：20 日 EMA 平滑趋势体重、14 天动态 TDEE 熔断护栏、饮食记忆编辑，以及基于安全底线的确定性聚餐恢复方案。
- **免登 iOS 快捷指令同步与低打扰提醒**：每账号独立 Webhook 令牌接收 Apple Health 体重（自动兼容 kg / lb）；支持 Web Push 低打扰餐次提醒。
- **私有账号体系**：仅通过后端 CLI 创建账号（`node:crypto` 内置 `scrypt` 加盐哈希），不开放公开自助注册，全部业务表强制按 `user_id` 隔离。

## 技术栈

| 层 | 技术 |
|----|------|
| 前端 PWA | `apps/web`（React 19、TypeScript、Vite 6、Tailwind CSS v4、TanStack Query、Vaul、vite-plugin-pwa / Workbox、Capacitor 7 配置） |
| 领域逻辑 | `packages/domain`（`@diet/domain`，纯 TS + Zod v4 + `node:test`，含 189 条中式/USDA 种子食物库） |
| 后端服务 | `services/server`（Fastify 5 + Drizzle ORM + PostgreSQL 17，独立 `package-lock.json` 与 Docker 部署） |
| 测试 | `node:test`（domain & server）、Vitest + Testing Library（web）、Playwright（Web PWA 冒烟） |

## 项目结构

```text
apps/web/              # React 19 + Vite 6 移动优先 PWA（Capacitor 7 就绪）
packages/domain/       # 共享科学营养与数学领域层（含 data/canonical-foods-seed.json）
services/server/       # Fastify 5 + PostgreSQL 17 API、SSE 助手、Webhook 与低打扰提醒调度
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

参考 `services/server/README.md` 配置 `services/server/.env`，启动 PostgreSQL 与 API 服务，然后使用 CLI 创建个人账号：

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
