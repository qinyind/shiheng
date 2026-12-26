# AGENTS.md

食衡（Meal Meter v2）：移动优先的个人/小圈子高精度饮食营养记录 PWA 与自适应代谢助手。

## 仓库结构

- `apps/web/`：唯一前端（`@meal-meter/web`，React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + TanStack Query + Vaul + `vite-plugin-pwa`，预留 Capacitor 7 壳配置）。视觉与组件规范遵循根目录 `DESIGN.md`（方案 A 苹果白瓷极净风，底部三栏导航：今日 / 助手 / 趋势 + 独立 `+` 球），包含 `/plan` 周计划与食谱采买、助手按住说话语音记餐与「附近找店」高德 `poi_id` 门店沉淀、趋势页「本周节奏与发现」与好店白名单。
- `packages/domain/`：共享纯 TypeScript 科学营养与数学领域层（`@diet/domain`，Zod v4）：8 态生熟隔离、Bognár/USDA 得率表、4 档二维吸油矩阵、三道物理自检门、GB 28050 kJ/kcal 校验、3 种 BMR 与 Boer FFM、20 日 EMA 趋势体重与 14 天动态 TDEE 护栏、确定性聚餐恢复引擎、周排班与 IOC 聚餐蓄水、食谱与毛重采买清单、高德 GCJ-02/Geohash/Haversine 与 32 项连锁长青单品、弹性周达标与 14 天门控跨周模式发现，以及内置种子食物库 `packages/domain/data/canonical-foods-seed.json`。
- `services/server/`：独立部署的个人/小圈子后端（Fastify 5 + Drizzle ORM + PostgreSQL 17，独立 `package-lock.json`，幂等迁移 `0001_v2_initial.sql` + `0002_v2_phase2.sql`）。支持同域 `/api/v1` REST + SSE、3MB multipart 图片上传、512KB/30s 语音解析（优雅降级 `fallback: "dictation"`）、可选 `AI_VISION_*` 视觉模型分流、仅服务端持有的 `AMAP_API_KEY`（`2 QPS` 限流 + `24h` `geohash6` 缓存 + 无 Key 降级）、AI FIFO 并发队列与客户端断连中止、iOS 快捷指令 Webhook 与低打扰 Web Push 提醒。单测使用内置内存 repository，无需 Postgres。
- `scripts/import-food-catalog.mjs`：多源食物库 ETL 导入脚本。
- `e2e/`：Playwright 移动视口（390×884）Web PWA 冒烟测试。
- `/data/`：根目录个人数据与本地文件（已 gitignore，不入库；`.gitignore` 仅忽略 `/data/`，不忽略 `packages/domain/data/`）。

## 常用命令（在仓库根目录执行）

- 领域层单测 + 覆盖率：`npm test`（`npm run test:domain`）
- 服务端测试：`npm run test:server`
- 前端类型检查 + Vitest 单测：`npm run test:web`
- Web PWA 生产构建：`npm run build`（输出到 `apps/web/dist/`）
- 全仓构建与测试串联：`npm run test:all`
- 代码检查：`npm run lint`
- 本地开发服务：`npm run dev`（Vite `http://127.0.0.1:5173`，`/api` 代理至 `127.0.0.1:8080`）
- 本地静态预览：`npm run start`（`http://127.0.0.1:4173`）
- Playwright Web 冒烟：`npm run test:e2e`
- CLI 创建账号：`npm --prefix services/server run user:create -- --username <user> --password "<pass>" --name "<name>"`

## 开发与提交流程注意

- 账号仅通过服务端 CLI 创建，无公开自助注册接口；所有业务查询必须带 `user_id` 隔离。
- 依赖初始化由 `.agents/environment.json` 自动安装根目录与 `services/server/` 依赖。
- 请勿提交 `.codegraph/`、`/data/` 或任何密钥文件（`.env`）。
