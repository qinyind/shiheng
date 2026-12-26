# CLAUDE.md

食衡（Meal Meter v2）个人/小圈子高精度饮食营养记录应用。前端统一在 `apps/web/`（`@meal-meter/web`，React 19 + Vite 6 + Tailwind v4 + `vite-plugin-pwa`，预留 Capacitor 7 移动打包配置），共享科学营养与数学领域层在 `packages/domain/`（`@diet/domain`，含 `packages/domain/data/canonical-foods-seed.json`），后端服务在 `services/server/`（独立部署与独立 `package-lock.json`，Fastify 5 + Drizzle ORM + PostgreSQL 17）。根目录 `/data/` 存个人数据文件（已 gitignore）。

## 常用命令（在根目录执行）

- **dev**:         `npm run dev`（Vite 开发服务器 `http://127.0.0.1:5173`，`/api` 默认代理到 `http://127.0.0.1:8080`）
- **build**:       `npm run build`（构建 PWA 静态产物至 `apps/web/dist/`）
- **start**:       `npm run start`（本地预览构建产物 `http://127.0.0.1:4173`）
- **test**:        `npm test`（`packages/domain` 单测 + 覆盖率）；服务端 `npm run test:server`；前端 `npm run test:web`；全仓 `npm run test:all`
- **lint**:        `npm run lint`（全仓 ESLint）
- **e2e**:         `npm run test:e2e`（Playwright 390×884 移动视口 Web PWA 冒烟）
- **user:create**: `npm --prefix services/server run user:create -- --username <user> --password "<pass>" --name "<name>"`

## 备注

- 仅根目录 `/data/` 与 `*.xlsx` 被 git 忽略，`packages/domain/data/` 为受跟踪的种子食物库目录。
- 视觉规范见 `DESIGN.md`（方案 A 极净白瓷，底部三栏导航：今日 / 助手 / 趋势）。
- 账号仅由后端 CLI 创建，全部数据按 `user_id` 严格隔离；所有 AI 助手餐食记录均须用户显式确认后写库。
- `.claude/` 与 `.codegraph/` 均被 git 忽略，仅本机生效。
