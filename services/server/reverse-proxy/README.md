# 统一反向代理网关（FQDN 同域版）

食衡 v2 网关使用 Caddy 2 为固定域名（FQDN）自动签发与续期 HTTPS 证书，不再依赖 6 天裸 IP 短期证书与 Certbot 定时任务。

## 架构特点

- **同域零 CORS**：`/` 直接托管 `apps/web/dist` PWA 静态产物，`/api/*` 与 `/health` 同域反代至本机 Fastify（默认 `127.0.0.1:18080`）。
- **超时梯度对齐**：Caddy 上游响应/读写超时 `70s` > 前端 `65s` > 后端 AI 上游 `55s`，避免长耗时多模态识餐被中间层提前掐断；启用 `flush_interval -1` 保障 `/api/v1/assistant/chat` SSE 流式输出零缓冲。
- **PWA 缓存策略**：`/assets/*` 长期不可变缓存，`/sw.js`、`/manifest.webmanifest`、`/index.html` 禁用缓存，确保新版 PWA 即时生效。

## 部署步骤

1. 将 `.env.example` 复制为 `.env`，填入已解析到本机的固定域名 `APP_DOMAIN` 以及前端构建目录 `WEB_DIST_DIR`：
   - **本地手动构建**：默认指向 `../../apps/web/dist`。
   - **自动化 CD 部署**：指向 `scripts/deploy-release.sh` 维护的原子切换软链（例如 `/opt/shiheng/web/current`）。部署脚本在原子切换软链后会检测运行中的 `gateway` 容器并自动刷新挂载（可通过 `RECREATE_GATEWAY=false` 关闭），确保 Caddy 立即提供新版静态产物且不改变 `Caddyfile` 的 `70s > 65s > 55s` 超时梯度与缓存头策略。
2. 执行 `docker compose up -d`。
3. 访问 `https://<APP_DOMAIN>/health` 确认 API 与自动 TLS 正常，访问 `https://<APP_DOMAIN>/` 打开 PWA。
