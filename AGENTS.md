# AGENTS.md

食衡（Meal Meter）：离线优先的跨端饮食营养记录应用。

## 仓库结构

- `apps/expo/`：唯一前端（Expo 57 / React Native 0.86 / react-native-web），覆盖 Web + iOS + Android。改动 Expo API 前同时遵守 `apps/expo/AGENTS.md`。
- `packages/domain/`：共享纯 TypeScript 领域逻辑（营养公式、餐次方案、状态迁移与同步合并），Web 与原生共用，禁止在前端重复实现。
- `services/server/`：独立部署的个人单用户后端（Fastify 5 + PostgreSQL，独立 `package-lock.json`）。表结构由 `services/server/src/repository.mjs` 在启动时自动初始化；单测使用内存 repository，无需 Postgres。
- `packages/db/`：历史 Cloudflare D1 / Drizzle 模板遗留，当前未被 `services/server/` 使用。
- `e2e/`：Playwright Web 端到端测试；`.maestro/smoke.yaml`：iOS / Android 共用 UI 冒烟流。
- `data/`：个人数据与发行产物（已 gitignore，不入库）。

## 常用命令（在仓库根目录执行）

- 领域层单测 + 覆盖率：`npm test`（`npm run test:domain`）
- 前端类型检查：`npm run test:expo`
- 前端 Jest 单测：`npm run test:expo:unit`
- 服务端测试：`npm run test:server`
- Web 静态构建：`npm run build`（输出到 `apps/expo/dist/`）
- 本地托管静态 Web 预览：`npm run start`（或 `npx serve apps/expo/dist -l 8081`）
- 启动 Expo 开发服务：`npm run dev`（端口 `8081`）
- Playwright Web E2E：`npm run test:e2e`
- 代码检查：`npm run lint`

## Remote Agents 云端开发注意

- 依赖初始化由 `.agents/environment.json` 自动安装根目录与 `services/server/` 依赖。
- Linux 云端沙箱可直接运行 domain / server / expo 单测、类型检查、Web 构建预览与浏览器测试；iOS / Android 原生编译与模拟器冒烟通过 GitHub Actions（`.github/workflows/ios-e2e.yml`、`build-android.yml`）执行。
- 请勿提交 `.codegraph/`、`data/` 或任何密钥文件（`.env`）。
