# 自建浏览器渲染服务（Docker，接入已有 Cloudflare Tunnel）

> 适用拓扑：你已运行一个 Cloudflare Tunnel，browserless 容器直接发布端口，
> 在现有 Tunnel 上加一条 Public Hostname 指向它即可，无需 Caddy、无需新建 Tunnel。
> tiny-feedhub 的 `browserless` 驱动契约：`POST {基址}/content`，请求体 `{ url, waitForTimeout, cookies }`，
> 响应为渲染后文本。参考实现：[ghcr.io/browserless/chromium](https://docs.browserless.io/)（v2）。

## 1. 启动 browserless 容器

`docker-compose.yml`：

```yaml
services:
  browserless:
    image: ghcr.io/browserless/chromium:latest
    restart: unless-stopped
    environment:
      TOKEN: "换成一段长随机字符串"   # 与 tiny-feedhub 的 RENDERER_TOKEN 一致
      CONCURRENT: "2"                 # 最大并发浏览器会话
      TIMEOUT: "60000"                # 单次渲染超时（毫秒）
      QUEUE_LIMIT: "10"
    tmpfs:
      - /tmp
    ports:
      - "127.0.0.1:3000:3000"        # 只绑定本机回环，公网摸不到 3000 端口
    deploy:
      resources:
        limits:
          memory: 2g
```

**端口绑定说明**：

- Tunnel 与 browserless 在**同一台机器** → 按 `127.0.0.1:3000:3000` 绑定，只有 Tunnel 能访问，最安全。
- Tunnel 在**另一台机器** → 改绑内网地址（如 `192.168.x.x:3000:3000`），并确认两机互通、3000 端口被防火墙挡在公网之外。不要用 `0.0.0.0` 直接暴露公网。

`docker compose up -d` 后本机先验证：

```bash
curl -s "http://127.0.0.1:3000/content?token=你的TOKEN" \
  -H 'content-type: application/json' \
  -d '{"url": "https://example.com", "waitForTimeout": 2000}' | head -c 200
```

## 2. 在现有 Tunnel 上加一条 Public Hostname

Cloudflare 控制台 → Zero Trust → Networks → Tunnels → 你的 Tunnel → Public Hostname → Add：

- Subdomain + Domain：如 `browser.example.com`（域名需在同一个 CF 账户）
- Service：同机部署填 `http://localhost:3000`；跨机填 `http://<内网IP>:3000`

保存后 DNS 记录自动创建，TLS 由 Cloudflare 终结，无需任何证书操作。

公网验证（应返回渲染后的 HTML）：

```bash
curl -s "https://browser.example.com/content?token=你的TOKEN" \
  -H 'content-type: application/json' \
  -d '{"url": "https://api.bilibili.com/x/web-interface/nav", "waitForTimeout": 5000}' \
  | grep -o "wbi_img" | head -1   # 输出 wbi_img 即全链路通
```

## 3. 接入 tiny-feedhub

```bash
pnpm wrangler secret put RENDERER_ENDPOINT   # https://browser.example.com
pnpm wrangler secret put RENDERER_TOKEN      # 与 compose 里的 TOKEN 一致
# RENDERER_DRIVER 可不填：配了 RENDERER_ENDPOINT 即自动优先走自建
```

Secret 变更自动生效，无需重新 deploy。之后强制刷新一次 bilibili 订阅确认；
`pnpm wrangler tail` 里应不再出现 `gate` 告警。

想固定走自建（不回退 CF 驱动），加一个 `RENDERER_DRIVER=browserless`；
删掉 `RENDERER_ENDPOINT` 则自动回退到 CF Browser Rendering（若配置了 CF 凭证）。

## 4. 运维与资源

- 内存：Chromium 空闲约 300MB，渲染峰值 1GB+，compose 里限了 2g；`CONCURRENT=2` 对 20 个以内的源足够。
- 自建服务无 Cloudflare 免费计划的浏览器时长限制（CF 驱动是每天 10 分钟）；并发由 `CONCURRENT` 与机器内存决定。
- 渲染请求携带 bilibili Cookie，全部经由 Cloudflare → 你的 Tunnel → 本机，链路加密；TOKEN 是唯一的公网防线，别用弱值。

## 5. 常见问题

| 现象 | 原因与处理 |
|---|---|
| Worker 日志出现 `browserless returned 401/403` | TOKEN 不一致：核对 compose 的 `TOKEN` 与 `RENDERER_TOKEN` |
| `browserless fetch failed` | Tunnel 的 Public Hostname 没加 / Service 地址不对 / browserless 没起来（先跑第 1 节的本机 curl） |
| 返回内容是 412/风控页（grep 不到 wbi_img） | `BILIBILI_COOKIE` 失效或字段太少，按 README 的精选字段列表更新 Secret |
| 渲染偶发超时 | 挑战页较慢：把 compose 的 `TIMEOUT` 调大到 90000 |
| 自建服务挂了会怎样 | 渲染器重试 3 次后抛错 → bilibili 路由 429/502，stale-if-error 回退旧 feed，恢复后自愈 |
