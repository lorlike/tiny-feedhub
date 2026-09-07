# tiny-feedhub

轻量 RSS feed 生成服务（RSSHub 替代品），TypeScript + Hono，主跑 Cloudflare Workers、副跑 Vercel Edge，供 Miniflux 订阅。

**设计取向**：只实现你实际订阅的路由；路由组 = 独立 npm 包 = 插件，手动装配；运行时依赖仅 `hono` + `cheerio`；在 serverless 免费额度内运行。

| 文档 | 内容 |
|---|---|
| [HANDOFF.md](./HANDOFF.md) | **交接文档：现状、Secrets 状态、踩坑记录、下一步（新会话先读）** |
| [REQUIREMENTS.md](./REQUIREMENTS.md) | 需求基线与决策记录 |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 架构蓝图：模块、接口、数据流、缓存策略 |
| [docs/plugin-guide.md](./docs/plugin-guide.md) | 插件开发指南（加路由必读） |
| [docs/browser-docker.md](./docs/browser-docker.md) | 自建浏览器渲染服务（Docker + 已有 Tunnel） |

## 当前状态（M0 ✅ / M1 ✅）

- 两层缓存：Cache API（L1，免费无配额压力）→ KV（L2，仅回源写入），TTL ±10% 抖动，回源失败回退旧值（stale-if-error）
- ETag / Last-Modified → 304：Miniflux 轮询命中时近乎零成本
- 路径 Token 鉴权（`/:key/<route>` 或 `?key=`），未配置则公开
- RSSHub 兼容：已装配路由的路径结构与 RSSHub 一致，输出 RSS 2.0，支持 `limit` / `filter` / `filterout`
- 结构化 JSON 日志；凭证缺失/失效（`cred_missing` / `cred_expired`）单独标记
- 插件未装配不进 bundle（tree-shaking），`pnpm check:size` 审查体积
- **M1 bilibili**：`/bilibili/user/video/:uid`。CF 出口 IP 被 bilibili WAF 硬封锁，故经 CF Browser Rendering（真 Chrome + Cookie 注入）渲染 nav/arc/search 端点取数；wbi 签名本地实现（混淆表与线上 JS 核对）；wbi key KV 缓存 12h；非渲染环境自动降级为直连路径。两个订阅 UID 已在 CF 线上验证

## 环境要求

- Node ≥ 20，pnpm ≥ 10（本项目用 11.x 验证）
- 部署需 Cloudflare 账号；`pnpm test` / `pnpm dev` 无需账号

## 本地开发

```bash
pnpm install
pnpm test          # 58 个测试：core 单测 + 插件 fixture + host 集成（另有真实联调测试，需 RUN_REAL_TESTS=1 + BILIBILI_COOKIE）
pnpm typecheck
cp dev.vars.example .dev.vars   # 本地 Secrets（已 gitignore）
pnpm dev           # wrangler dev，KV 用本地模拟
```

本地访问（`.dev.vars` 设了 `ACCESS_KEY=dev-access-key` 时）：

```
http://localhost:8787/dev-access-key/hackernews/best
```

## 部署（Cloudflare）

```bash
pnpm wrangler login
pnpm wrangler kv namespace create CACHE   # 把输出的 id 填入 wrangler.jsonc
pnpm wrangler secret put ACCESS_KEY       # 自定义访问 token
pnpm wrangler secret put BILIBILI_COOKIE  # bilibili 路由必需：浏览器完整 Cookie（见下）
pnpm wrangler secret put RENDERER_ACCOUNT_ID   # CF 账户 ID（whoami 输出）
pnpm wrangler secret put RENDERER_API_TOKEN    # API Token（My Profile → API Tokens → 自定义，权限 Account→Browser Rendering→Edit）
pnpm deploy
```

> **bilibili 路由依赖渲染器**：bilibili WAF 对 Cloudflare 出口 IP 硬封锁，普通 fetch 无法访问其 API。
> Worker 会改走渲染器（真浏览器执行 gaia 挑战 + 注入 Cookie）拿到数据，
> 未配置任何渲染器时 bilibili 路由会返回 429。

### 浏览器渲染模块（src/browser/）

独立模块，双平台通用，驱动可插拔，按环境变量自动选择（自建服务的 Docker Compose 部署文档见 [docs/browser-docker.md](./docs/browser-docker.md)）：

| 驱动 | 触发配置 | 说明 |
|---|---|---|
| `browserless`（自建） | `RENDERER_ENDPOINT`（可选 `RENDERER_TOKEN`） | 你的服务器上的 Playwright/Puppeteer Docker 服务（ghcr.io/browserless/chromium 等），标准契约 `POST {endpoint}/content`，请求体 `{url, waitForTimeout, cookies}`，响应为渲染后文本 |
| `cf-browser-rest`（托管） | `RENDERER_ACCOUNT_ID` + `RENDERER_API_TOKEN` | Cloudflare Browser Rendering REST，免费计划每天 10 分钟浏览器时间、限速 1 次/10s |

`RENDERER_DRIVER` 可显式指定 `browserless` / `cf-browser-rest` / `off` 覆盖自动检测（默认：配了 `RENDERER_ENDPOINT` 用自建，否则用 CF）。

自建服务注意事项：Worker 在 Cloudflare 边缘发起请求，服务需公网可达（你已有 Tunnel，加一条 Public Hostname 指向容器端口即可）；Cookie 会随渲染请求发往你的服务器，请确保其可信。
```

部署后验证：

```bash
curl -i "https://tiny-feedhub.<你的子域>.workers.dev/<ACCESS_KEY>/hackernews/best"
# 记下响应里的 etag，再发一次带 -H "If-None-Match: <etag>" → 应得到 304
```

## 订阅 URL（填进 Miniflux）

两种等价形式，选一种：

```
https://tiny-feedhub.<子域>.workers.dev/<ACCESS_KEY>/hackernews/best
https://tiny-feedhub.<子域>.workers.dev/<ACCESS_KEY>/bilibili/user/video/206214
https://tiny-feedhub.<子域>.workers.dev/hackernews/best?key=<ACCESS_KEY>
```

**路由管理页**：访问 `/admin`（如 `https://tiny-feedhub.<子域>.workers.dev/admin`），输入 ACCESS_KEY 即可查看已装配路由的元信息（名称/路径/TTL/凭证状态/渲染器）。数据来自 `GET /api/routes?key=<ACCESS_KEY>`，与 registry 实时同步。

未设置 `ACCESS_KEY` 时为公开访问（不推荐，配额会被盗刷）。

## HTTP 语义

| 状态码 | 含义 | 客户端应对 |
|---|---|---|
| 200 | 正常，`application/rss+xml; charset=utf-8` | — |
| 304 | `If-None-Match` / `If-Modified-Since` 命中 | — |
| 403 | Token 缺失或错误（有意不区分，防探测） | 检查订阅 URL 中的 key |
| 404 | 路由未装配或拼写错误 | 确认 `src/routes/index.ts` |
| 502 | 上游失败且无旧缓存可回退 | 稍后自动恢复（有旧值时返回 200 + `X-Tiny-Feedhub-Stale: 1`） |
| 503 | `cred_missing` / `cred_expired`（凭证缺失/失效）或 `render_unavailable` | 按 JSON 日志中的标记更换凭证或配置渲染后端 |

所有响应均带 `etag` 与 `last-modified`；stale 响应额外带 `x-tiny-feedhub-stale: 1`。

## 配置参考

| 配置 | 提供方式 | 说明 |
|---|---|---|
| `CACHE` | `wrangler.jsonc` KV binding | L2 缓存；本地 dev 自动用模拟 |
| `ACCESS_KEY` | Secret | 访问 token；未设置 = 公开 |
| `BILIBILI_COOKIE` | Secret | bilibili 路由必需。建议浏览器完整 Cookie 中的精选字段（buvid3/buvid4/b_nut/_uuid/buvid_fp/SESSDATA/bili_jct/DedeUserID/DedeUserID__ckMd5/bili_ticket/b_lsid）；失效时该路由 503（`cred_expired`） |
| `RENDERER_ENDPOINT` | 环境变量/Secret | 自建 Browserless 兼容服务基址（配置后渲染优先走自建驱动） |
| `RENDERER_TOKEN` | Secret | 自建服务的鉴权 TOKEN（可选） |
| `RENDERER_ACCOUNT_ID` | Secret | CF 账户 ID，启用 CF Browser Rendering 驱动 |
| `RENDERER_API_TOKEN` | Secret | API Token（权限：Account → Browser Rendering → Edit）；免费计划可用，限流由渲染器内部重试消化 |
| `RENDERER_DRIVER` | 环境变量/Secret | `browserless` / `cf-browser-rest` / `off`，显式覆盖自动检测 |
| `ZHIHU_COOKIE` | Secret | 知乎路由凭证（M2） |

## 免费额度预算（个人规模）

- **请求数**：Miniflux 每 15 分钟轮询 × 20 源 ≈ 2k/天，免费额度 100k/天，充裕。
- **KV 写入是紧约束**（1000/天）：只在缓存回源时写，≈ 源数 × 86400/TTL。20 源 / 30 分钟 TTL ≈ 960/天——反爬严的源请把 `ttl` 调到 ≥ 3600。
- **KV 读取**：L1（Cache API）命中不触碰 KV，免费 100k/天，通常无忧。

## 目录

```
src/            host：Hono app、registry、平台适配（cloudflare/vercel）、装配入口
  browser/      ★ 独立浏览器渲染模块：驱动工厂 + cf-browser-rest（托管）+ browserless（自建 Docker）
  platform/     cloudflare.ts / vercel.ts
  middleware/   auth、conditional（304）
packages/core/  @tiny-feedhub/core：插件契约、两层缓存、fetch 封装、RSS 生成、MD5
packages/plugin-hackernews/ 路由组插件（/hackernews/best）
packages/plugin-bilibili/   路由组插件（/bilibili/user/video/:uid，wbi 签名）
api/            Vercel Edge 入口
test/           host 集成测试（鉴权/缓存/304/stale/渲染器）
```
