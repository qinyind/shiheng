# 食衡 Meal Meter v2 后端服务

基于 **Fastify 5 + Drizzle ORM + PostgreSQL 17** 的个人/小圈子饮食营养记录后端，采用同域 `/api/v1` REST + SSE + Webhook 架构，所有业务表强制按 `user_id` 隔离，无公开注册、无邀请码系统。

## 快速启动与账号创建

1. 复制 `.env.example` 为 `.env`，填入 `POSTGRES_PASSWORD`、`APP_ORIGIN`、`AI_API_KEY` 及可选的 VAPID 推送密钥。
2. 启动服务：`docker compose up -d --build`（API 容器内存上限 `384m`，默认监听 `127.0.0.1:18080`）。
3. 使用极简 CLI 创建个人账号（`node:crypto` 内置 `scrypt` 加盐哈希）：
   ```bash
   npm run user:create -- --username alice --password "your-strong-password" --name "Alice"
   ```
4. 反向代理部署见 `reverse-proxy/README.md`：固定域名 FQDN 自动 TLS，`/` 托管 PWA 静态产物，`/api/*` 同域反代（零 CORS，超时梯度：Caddy `70s` > 前端 `65s` > 后端 AI 上游 `55s`）。

## 运行测试（无需 Postgres）

```bash
NODE_OPTIONS="--max-old-space-size=2048" npm --prefix services/server test
```

## 核心特性

- **二进制 multipart 上传**：`@fastify/multipart` 单图上限 `3MB`，取代旧版 13MB Base64 JSON。
- **AI 并发控制与断连保护**：默认 `AI_MAX_CONCURRENT=4` 配轻量内存 FIFO 等待队列（默认上限 16）、同输入 in-flight 去重、客户端断连自动 `AbortController` 中止上游请求，上游超时 `55_000ms`。
- **科学核验与安全底线**：
  - 严格 8 态生熟隔离 + Bognár/USDA 生熟得率折算 + 二维吸油矩阵 + 三道物理自检门（Atwater 15% / 能量密度包络 / 双轨 40% 自检）。
  - GB 28050 营养标签 OCR 自动识别 kJ/kcal 并按 `÷ 4.184` 换算，超 25% 偏差或串列自动阻断落库。
  - 20 日 EMA 趋势体重（`±2.0 kg` Winsorize + 缺失日线性插值）与 4 条动态 TDEE 熔断护栏。
  - 100% 确定性聚餐恢复引擎（IOC 2023 热量底线、蛋白/脂肪底线、单日扣减 `≤ min(15%, 300 kcal)`、最多分摊 3-4 天、ACSM 净耗 `× 0.72 ≤ 300 kcal`）。
- **免登 iOS 快捷指令同步**：每账号独立 `webhookToken`，支持 `POST /api/v1/webhooks/weight/:webhookToken` 自动写入 Apple Health 体重（自动兼容 `kg` / `lb`）。
- **低打扰智能提醒**：`src/reminderScheduler.mjs` 每日最多推送 2 次，发送前查库（已记当餐自动跳过），遇 `410 Gone` 自动清理失效订阅。
