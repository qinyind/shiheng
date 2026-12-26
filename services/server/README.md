# 食衡 Meal Meter v2 后端服务

基于 **Fastify 5 + Drizzle ORM + PostgreSQL 17** 的个人/小圈子饮食营养记录后端，采用同域 `/api/v1` REST + SSE + Webhook 架构，所有业务表强制按 `user_id` 隔离，仅通过后端 CLI 创建账号，不开放公开自助注册。

## 快速启动与账号创建

1. 复制 `.env.example` 为 `.env`，填入 `POSTGRES_PASSWORD`、`APP_ORIGIN`、`AI_API_KEY`，以及可选的视觉分流配置（`AI_VISION_BASE_URL` / `AI_VISION_API_KEY` / `AI_VISION_MODEL`）、高德 Web 服务密钥（`AMAP_API_KEY`）与 VAPID 推送密钥。
2. 启动服务：`docker compose up -d --build`（API 容器内存上限 `384m`，默认监听 `127.0.0.1:18080`；服务启动自动幂等执行 `drizzle/0001_v2_initial.sql` 与 `drizzle/0002_v2_phase2.sql`）。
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

### Phase 1 科学底座
- **二进制 multipart 上传**：`@fastify/multipart` 单图上限 `3MB`，取代旧版 13MB Base64 JSON。
- **AI 并发控制与断连保护**：默认 `AI_MAX_CONCURRENT=4` 配轻量内存 FIFO 等待队列（默认上限 16）、同输入 in-flight 去重、客户端断连自动 `AbortController` 中止上游请求，上游超时 `55_000ms`。
- **科学核验与安全底线**：
  - 严格 8 态生熟隔离 + Bognár/USDA 生熟得率折算 + 二维吸油矩阵 + 三道物理自检门（Atwater 15% / 能量密度包络 / 双轨 40% 自检）。
  - GB 28050 营养标签 OCR 自动识别 kJ/kcal 并按 `÷ 4.184` 换算，超 25% 偏差或串列自动阻断落库。
  - 20 日 EMA 趋势体重（`±2.0 kg` Winsorize + 缺失日线性插值）与 4 条动态 TDEE 熔断护栏。
  - 100% 确定性聚餐恢复引擎（IOC 2023 热量底线、蛋白/脂肪底线、单日扣减 `≤ min(15%, 300 kcal)`、最多分摊 3-4 天、ACSM 净耗 `× 0.72 ≤ 300 kcal`）。
- **免登 iOS 快捷指令同步**：每账号独立 `webhookToken`，支持 `POST /api/v1/webhooks/weight/:webhookToken` 自动写入 Apple Health 体重（自动兼容 `kg` / `lb`）。
- **低打扰智能提醒**：`src/reminderScheduler.mjs` 每日最多推送 2 次，发送前查库（已记当餐自动跳过），遇 `410 Gone` 自动清理失效订阅。

### Phase 2 场景闭环
- **视觉模型分流与语音多模态**：配置 `AI_VISION_*` 时含图请求自动分流视觉模型，纯文本主模型（如 DeepSeek）收到图片时返回明确指引；`POST /api/v1/assistant/parse-audio` 支持 `≤ 512KB / ≤ 30s` 语音拆解并返回可编辑 `transcript`，上游不支持时优雅返回 `422 { fallback: "dictation" }`。
- **周排班、聚餐提前蓄水与 AI 食谱/采买清单**：`/api/v1/plan/week`、`/api/v1/plan/week/day`、`/api/v1/plan/week/batch` 与 `/api/v1/assistant/plan-command`（纯预览不直接写库）均严格执行 IOC 单日安全蓄水上限（`≤ min(target*18%, 350 kcal)` 且不击穿蛋白与单日紧急脂肪底线），并与 `GET /api/v1/today` 实时联动；`/api/v1/plan/generate-recipes` 生成食谱预览并由服务端按 `ediblePct` 确定性聚合毛重采买清单。
- **高德 `poi_id` 外食沉淀飞轮**：`src/amap.mjs` 仅在后端调用高德接口（绝不下发 `AMAP_API_KEY`），仅中国大陆坐标转 GCJ-02（严禁逆向转回 WGS-84），内置 `2 QPS` 内存令牌桶限流与 `24h` `geohash6` 缓存，未配 Key 时仍按纯 GPS 距离返回已沉淀好店；支持 `poi_id` 收藏、实测菜品绑定与一键复点记账（同步更新 `visitCount` 与 `lastVisitedAt`）。
- **跨周隐形漏洞归因与低压力周复盘**：`GET /api/v1/insights/weekly` 与 `POST /api/v1/insights/dismiss` 提供默认 `5/7` 天弹性达标与 `≥ 14` 天门控的 4 类确定性跨周漏洞检测（周末溢出、午饭低蛋白诱发晚间超标、低置信度盲估偏高、减脂过快/平台期）。
