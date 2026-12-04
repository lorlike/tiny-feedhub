# 固定 IP 转发服务（Docker）

> 用途：Cloudflare Workers 的出口 IP 可能被目标站点按段拉黑。本服务跑在**你自己的
> 服务器**上，替 Workers 发起请求，从而固定出口 IP。
>
> 这不是浏览器渲染，只是 HTTP 转发——请求语义不变。

---

## 1. 为什么不用 squid 正向代理

Cloudflare Workers 的 `fetch` **不支持 CONNECT / 自定义 dispatcher**，
无法使用标准正向代理协议。因此改为反向代理形态：把目标 URL 放在请求体里。

与 `src/proxy/upstream.ts` 的契约一一对应：

```
POST /fetch
headers: { authorization: Bearer <PROXY_TOKEN>, content-type: application/json }
body: { url, method?, headers?, body? }
→ 原样透传上游的 status / content-type / body

GET /health → {"status":"ok", ...}
```

## 2. 启动

```bash
cd docker/proxy

# 生成一个强 token（Workers 侧要用同一个值）
export PROXY_TOKEN="$(openssl rand -hex 32)"
echo "PROXY_TOKEN=$PROXY_TOKEN" >> .env

# 可选：收紧允许转发的域名
echo "ALLOW_HOSTS=api.bilibili.com,hacker-news.firebaseio.com" >> .env

docker compose up -d
```

`docker-compose.yml` 会从 shell 的 `PROXY_TOKEN` 读取；也可以写成 `.env` 文件让 compose 自动加载。

验证：

```bash
# 探活
curl http://127.0.0.1:8788/health
# {"status":"ok","auth":true,"allowHosts":["api.bilibili.com",...]}

# 转发（无 token 应 401）
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://127.0.0.1:8788/fetch \
  -H 'content-type: application/json' \
  -d '{"url":"https://api.bilibili.com/x/web-interface/nav"}'
# 401

# 带 token
curl -s -X POST http://127.0.0.1:8788/fetch \
  -H "authorization: Bearer $PROXY_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"url":"https://api.bilibili.com/x/web-interface/nav"}' | head -c 200
```

确认出口 IP（应是你服务器的 IP，而不是 Cloudflare 的）：

```bash
curl -X POST http://127.0.0.1:8788/fetch \
  -H "authorization: Bearer $PROXY_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"url":"https://icanhazip.com"}'
```

## 3. 让 Workers 能访问到

Workers 在 Cloudflare 边缘，必须经公网访问你的转发服务。三种方式：

**Cloudflare Tunnel**（你已有，推荐）：
- 新增 Public Hostname → Service `http://<你的服务器内网IP>:8788`
- 这样无需开放防火墙端口

**直接暴露 + 防火墙白名单**：
- 把 `ports` 改成 `"8788:8788"`，防火墙只允许 Cloudflare IP 段访问

**Caddy / nginx 反代**：加一层 TLS 与 basic auth

> **务必设 `PROXY_TOKEN`**：无认证的转发服务一旦暴露，会被扫描器当作开放代理滥用。

## 4. 接入 tiny-feedhub

`wrangler.toml`：

```toml
[vars]
PROXY_ENDPOINT = "https://proxy.example.com"   # 你的 Tunnel 域名
```

Secret：

```bash
pnpm wrangler secret put PROXY_TOKEN   # 与转发服务的 PROXY_TOKEN 一致
pnpm deploy                            # [vars] 改动需 deploy；Secret 即时生效
```

本地 `.env`：

```bash
PROXY_ENDPOINT=http://127.0.0.1:8788
PROXY_TOKEN=<同上>
```

## 5. 声明哪些路由走代理

```ts
needFixedIp: true,   // 声明需要固定出口 IP
```

| `needFixedIp` | 配了 `PROXY_ENDPOINT` | 实际出口 |
|---|---|---|
| `true` | 是 | 转发服务（固定 IP） |
| `true` | 否 | Workers 默认出口 + warn 日志 |
| `false` | 是 | Workers 默认出口 |

bilibili 插件已声明为 `true`。

## 6. 验证连通性

管理页 `/admin` 点「测试连通性」，会**经转发服务真实出网**并显示出口 IP。

命令行：

```bash
curl "https://tiny-feedhub.<子域>.workers.dev/api/proxy-check"
# {"configured":true,"ok":true,"ip":"14.220.187.85","ms":3559}
```

## 7. 排查

| 现象 | 原因 |
|---|---|
| Workers 侧返回 401 | `PROXY_TOKEN` 两边不一致 |
| 返回 403 `host not allowed` | 目标域名不在 `ALLOW_HOSTS` |
| **管理页「测试连通性」报 403 /「被白名单拦截」** | 探活目标是 `icanhazip.com` 或 `ifconfig.me`，但 `ALLOW_HOSTS` 里没放行。把它们加进去后重试即可 |
| 返回 502 | 转发服务自身出网失败（检查服务器网络 / DNS） |
| 返回 502 | 转发服务自身出网失败（检查服务器网络 / DNS） |
| 探活成功但 feed 仍 429 | 目标站点封了你服务器的 IP（换服务器或换网络） |
| Workers 完全连不上 | Tunnel 没配 / 端口没开 / `PROXY_ENDPOINT` 拼错 |

## 8. 生产建议

- `PROXY_TOKEN` 用 `openssl rand -hex 32` 生成，不要用弱值
- `ALLOW_HOSTS` 收紧到实际需要的域名，别留空
- 转发服务器上不要放其他敏感服务——它会被你的出口 IP 关联到
- 日志里有每次转发的 url 与耗时，便于排查；如需更详细可自行扩展
