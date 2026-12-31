# 食衡 Meal Meter v2 后端服务

基于 **Fastify 5 + Drizzle ORM + PostgreSQL 17** 的个人/小圈子饮食营养记录后端，采用同域 `/api/v1` REST + SSE 架构，所有业务表强制按 `user_id` 隔离，仅通过后端 CLI 创建账号，不开放公开自助注册。

## 快速启动与账号创建

1. 复制 `.env.example` 为 `.env`，填入 `POSTGRES_PASSWORD`、`APP_ORIGIN`、`AI_API_KEY`，以及可选的视觉分流配置（`AI_VISION_BASE_URL` / `AI_VISION_API_KEY` / `AI_VISION_MODEL`）、高德 Web 服务密钥（`AMAP_API_KEY`）与 VAPID 推送密钥。
2. 启动服务：
   - **生产/预发布（拉取不可变 GHCR 镜像）**：`services/server/compose.yaml` 默认拉取 `${API_IMAGE:-ghcr.io/qinyind/shiheng-api}:${IMAGE_TAG:-latest}`，不在宿主机本地构建。
     ```bash
     API_IMAGE=ghcr.io/qinyind/shiheng-api IMAGE_TAG=v2.1.0 docker compose up -d --no-build
     ```
   - **本地开发构建**：叠加 `compose.dev.yaml` 启用本地 `Dockerfile` 构建（API 容器内存上限 `384m`，Postgres `256m`，默认监听 `127.0.0.1:18080`；服务启动自动幂等执行 `drizzle/0001_v2_initial.sql` 与 `drizzle/0002_v2_phase2.sql`）：
     ```bash
     docker compose -f compose.yaml -f compose.dev.yaml up -d --build
     ```
3. 使用极简 CLI 创建个人账号（`node:crypto` 内置 `scrypt` 加盐哈希）：
   ```bash
   npm run user:create -- --username alice --password "your-strong-password" --name "Alice"
   ```
4. 反向代理部署见 `reverse-proxy/README.md`：固定域名 FQDN 自动 TLS，`/` 托管 PWA 静态产物，`/api/*` 同域反代（零 CORS，超时梯度：Caddy `70s` > 前端 `65s` > 后端 AI 上游 `55s`）。

## 自动化发布与持续部署（CI/CD）

仓库通过 `.github/workflows/release-deploy.yml` 与宿主机脚本 `scripts/deploy-release.sh` 提供端到端不可变发布与自动回滚能力：

### 触发与发布流程

- **合并到 `main`**：运行全量校验（`test:domain`、`test:server`、`test:web`、`test:parity`、`lint`、`build`），推送 `ghcr.io/qinyind/shiheng-api:sha-<7位SHA>`，打包带 `SHA256SUMS` 的 PWA 归档并上传 workflow artifact；若 `staging` 环境已配置 SSH Secrets 则自动部署到预发布，未配置时安全跳过以免阻塞 `main` CI。
- **推送 `v*` 标签（如 `v2.1.0`）**：除推送 `sha-<7位SHA>`、`v2.1.0` 与 `latest` 镜像外，自动创建 GitHub Release 并附带 `shiheng-web-<tag>.tar.gz` 与 `SHA256SUMS`，随后在 `production` GitHub Environment 审批门控放行后通过 SSH 部署到生产宿主机。
- **手动触发（`workflow_dispatch`）**：可选择目标环境（`staging` / `production`）与可选 `release_tag`。

### GitHub Environments 与 Secrets 配置

在仓库 **Settings -> Environments** 创建以下两个环境（不要在代码仓库中硬编码任何主机地址、密钥或 Token）：

1. **`staging`**：用于 `main` 分支自动预发布（可选配置审核人）。
2. **`production`**：**必须开启 Required reviewers**，确保每次生产上线均经人工审批后才建立 SSH 连接。

各环境所需 Secrets：

| Secret 名称          | 必填       | 说明                                                                              |
| -------------------- | ---------- | --------------------------------------------------------------------------------- |
| `DEPLOY_HOST`        | 是         | 宿主机域名或 IP（建议内网/Tailscale 地址）                                        |
| `DEPLOY_USER`        | 是         | 专用非 root 部署账号（如 `shiheng-deploy`）                                       |
| `DEPLOY_SSH_KEY`     | 是         | 部署账号专用 SSH 私钥（PEM/OpenSSH 格式）                                         |
| `DEPLOY_PORT`        | 否         | SSH 端口，默认 `22`                                                               |
| `DEPLOY_PATH`        | 否         | 宿主机部署根目录，默认 `/opt/shiheng`                                             |
| `DEPLOY_KNOWN_HOSTS` | 推荐       | 宿主机 SSH 公钥指纹（`ssh-keyscan` 输出）；配置后启用 `StrictHostKeyChecking=yes` |
| `GHCR_READ_TOKEN`    | 私有包必填 | 仅含 `read:packages` 权限的 PAT，用于宿主机拉取私有 GHCR 镜像                     |
| `GHCR_USERNAME`      | 否         | 配合 `GHCR_READ_TOKEN` 使用的 GitHub 用户名                                       |
| `APP_HEALTH_URL`     | 否         | 仅 `production` 可选，如 `https://<APP_DOMAIN>/health`，部署后做公网 TLS 探活     |

### 宿主机一次性初始化

1. **创建非 root 部署用户并授予最小 Docker 权限**：
   ```bash
   sudo useradd -m -s /bin/bash shiheng-deploy
   sudo usermod -aG docker shiheng-deploy
   sudo mkdir -p /opt/shiheng/{services/server,scripts,releases/web,web,state}
   sudo chown -R shiheng-deploy:shiheng-deploy /opt/shiheng
   ```
   将 CI 对应的 SSH 公钥写入 `/home/shiheng-deploy/.ssh/authorized_keys`（权限 `0600`）。
2. **准备服务端 `.env` 与外部网络**：
   - 将 `services/server/.env.example` 复制到 `/opt/shiheng/services/server/.env` 并填入生产密钥（CI 每次部署仅同步 `compose.yaml`，绝不覆盖 `.env`）。
   - 确认外部网络存在（默认 `cpamp_default`）：`docker network inspect cpamp_default`。
3. **配置 Caddy `WEB_DIST_DIR` 软链路径**：
   - 在 `services/server/reverse-proxy/.env` 中将 `WEB_DIST_DIR` 指向 `/opt/shiheng/web/current`（由 `scripts/deploy-release.sh` 原子切换，见 `reverse-proxy/README.md`）。

### 自动健康检查回滚与手动回滚

`scripts/deploy-release.sh` 每次部署会先拉取固定标签的 GHCR 镜像、校验 `SHA256SUMS`、解压到 `releases/web/<tag>`、通过 `ln -sfn` + `mv -Tf` 原子切换 `web/current` 软链，并执行 `docker compose up -d --no-build api` 后轮询 `http://127.0.0.1:${API_HOST_PORT:-18080}/health`：

- **自动回滚**：若 `/health` 在超时时间内未返回 HTTP 200 且 `ok: true`，脚本自动切回上一版本的 `web/current` 软链与上一镜像标签并重启 `api`，随后返回非零退出码使工作流标红。
- **状态审计文件**：部署成功后写入 `/opt/shiheng/state/active-release.env`（记录 `ACTIVE_TAG`、`ACTIVE_SHA`、`PREVIOUS_TAG`、`PREVIOUS_SHA` 等）。
- **手动确定性部署 / 回滚**：
  ```bash
  # 一键回滚到 state/active-release.env 中记录的 PREVIOUS_TAG
  /opt/shiheng/scripts/deploy-release.sh --rollback --deploy-root /opt/shiheng

  # 或指定任意历史版本标签部署（本地已缓存时直接复用，否则从 GitHub Release 下载并校验 SHA256SUMS）
  /opt/shiheng/scripts/deploy-release.sh v2.0.0 --deploy-root /opt/shiheng
  ```
- **数据库迁移提示**：`services/server/drizzle/` 下的 SQL 迁移为前向幂等脚本，若发布包含破坏性表结构变更，数据库回滚需由运维手动处理。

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
- **低打扰智能提醒**：`src/reminderScheduler.mjs` 每日最多推送 2 次，发送前查库（已记当餐自动跳过），遇 `410 Gone` 自动清理失效订阅。

### Phase 2 场景闭环

- **视觉模型分流与语音多模态**：配置 `AI_VISION_*` 时含图请求自动分流视觉模型，纯文本主模型（如 DeepSeek）收到图片时返回明确指引；`POST /api/v1/assistant/parse-audio` 支持 `≤ 512KB / ≤ 30s` 语音拆解并返回可编辑 `transcript`，上游不支持时优雅返回 `422 { fallback: "dictation" }`。
- **周排班、聚餐提前蓄水与 AI 食谱/采买清单**：`/api/v1/plan/week`、`/api/v1/plan/week/day`、`/api/v1/plan/week/batch` 与 `/api/v1/assistant/plan-command`（纯预览不直接写库）均严格执行 IOC 单日安全蓄水上限（`≤ min(target*18%, 350 kcal)` 且不击穿蛋白与单日紧急脂肪底线），并与 `GET /api/v1/today` 实时联动；`/api/v1/plan/generate-recipes` 生成食谱预览并由服务端按 `ediblePct` 确定性聚合毛重采买清单。
- **高德 `poi_id` 外食沉淀飞轮**：`src/amap.mjs` 仅在后端调用高德接口（绝不下发 `AMAP_API_KEY`），仅中国大陆坐标转 GCJ-02（严禁逆向转回 WGS-84），内置 `2 QPS` 内存令牌桶限流与 `24h` `geohash6` 缓存，未配 Key 时仍按纯 GPS 距离返回已沉淀好店；支持 `poi_id` 收藏、实测菜品绑定与一键复点记账（同步更新 `visitCount` 与 `lastVisitedAt`）。
- **跨周隐形漏洞归因与低压力周复盘**：`GET /api/v1/insights/weekly` 与 `POST /api/v1/insights/dismiss` 提供默认 `5/7` 天弹性达标与 `≥ 14` 天门控的 4 类确定性跨周漏洞检测（周末溢出、午饭低蛋白诱发晚间超标、低置信度盲估偏高、减脂过快/平台期）。
