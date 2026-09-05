# tiny-feedhub

轻量 RSS feed 生成服务（RSSHub 替代品），TypeScript + Hono，主跑 Cloudflare Workers、副跑 Vercel Edge，供 Miniflux 订阅。

**设计取向**：只实现你实际订阅的路由；路由组 = 独立 npm 包 = 插件，手动装配；运行时依赖仅 `hono` + `cheerio`；在 serverless 免费额度内运行。

| 文档 | 内容 |
|---|---|
| [REQUIREMENTS.md](./REQUIREMENTS.md) | 需求基线与决策记录 |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 架构蓝图：模块、接口、数据流、缓存策略 |
| [docs/plugin-guide.md](./docs/plugin-guide.md) | 插件开发指南（加路由必读） |

## 当前状态（M0 已实现，线上部署待执行）

- 两层缓存：Cache API（L1，免费无配额压力）→ KV（L2，仅回源写入），TTL ±10% 抖动，回源失败回退旧值（stale-if-error）
- ETag / Last-Modified → 304：Miniflux 轮询命中时近乎零成本
- 路径 Token 鉴权（`/:key/<route>` 或 `?key=`），未配置则公开
- RSSHub 兼容：已装配路由的路径结构与 RSSHub 一致，输出 RSS 2.0，支持 `limit` / `filter` / `filterout`
- 结构化 JSON 日志；凭证缺失/失效（`cred_missing` / `cred_expired`）单独标记
- 插件未装配不进 bundle（tree-shaking），`pnpm check:size` 审查体积

## 环境要求

- Node ≥ 20，pnpm ≥ 10（本项目用 11.x 验证）
- 部署需 Cloudflare 账号；`pnpm test` / `pnpm dev` 无需账号

## 本地开发

```bash
pnpm install
pnpm test          # 43 个测试：core 单测 + 插件 fixture + host 集成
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
pnpm deploy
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
https://tiny-feedhub.<子域>.workers.dev/hackernews/best?key=<ACCESS_KEY>
```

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
| `BILIBILI_COOKIE` | Secret | Bilibili 路由凭证（M1） |
| `ZHIHU_COOKIE` | Secret | 知乎路由凭证（M2） |
| `RENDERER_ENDPOINT` / `RENDERER_TOKEN` | Secret | 外部渲染后端（M3） |

## 免费额度预算（个人规模）

- **请求数**：Miniflux 每 15 分钟轮询 × 20 源 ≈ 2k/天，免费额度 100k/天，充裕。
- **KV 写入是紧约束**（1000/天）：只在缓存回源时写，≈ 源数 × 86400/TTL。20 源 / 30 分钟 TTL ≈ 960/天——反爬严的源请把 `ttl` 调到 ≥ 3600。
- **KV 读取**：L1（Cache API）命中不触碰 KV，免费 100k/天，通常无忧。

## 目录

```
src/                        host：Hono app、registry、平台适配、装配入口
  routes/index.ts           ★ 手动装配入口（唯一要维护的路由清单）
  platform/                 cloudflare.ts / vercel.ts
  middleware/               auth、conditional（304）
packages/core/              @tiny-feedhub/core：插件契约、两层缓存、fetch 封装、RSS 生成、MD5
packages/plugin-hackernews/ 路由组插件示例（/hackernews/best）
api/                        Vercel Edge 入口（M4 实测）
test/                       host 集成测试（鉴权/缓存/304/stale）
docs/                       插件开发指南
```
