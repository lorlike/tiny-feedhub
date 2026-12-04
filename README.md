# tiny-feedhub

[![CI](https://github.com/lorlike/tiny-feedhub/actions/workflows/ci.yml/badge.svg)](https://github.com/lorlike/tiny-feedhub/actions/workflows/ci.yml)

轻量 RSS feed 生成服务（RSSHub 替代品），TypeScript + Hono，部署在 Cloudflare Workers，供 Miniflux 订阅。

**设计取向**：只实现你实际订阅的路由；路由组 = 独立 npm 包 = 插件，手动装配；运行时依赖仅 `hono` + `cheerio` + `@noble/hashes`；在 Workers 免费额度内运行。

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 架构蓝图：模块、接口、数据流、缓存策略、踩坑记录 |
| [docs/plugin-guide.md](./docs/plugin-guide.md) | 插件开发指南（加路由必读） |
| [docker/proxy/README.md](./docker/proxy/README.md) | 固定 IP 转发服务（Docker，跑在自己的服务器） |

生产入口：**`https://feedhub.lorlike.dpdns.org`**（自定义域）。`tiny-feedhub.lorlike-me.workers.dev` 仍指向同一 Worker，但部分地区 DNS 污染，仅作应急入口。

## 当前状态（M0 ✅ / M1 ✅）

- 单层缓存：Cloudflare Cache API（免费、无配额压力），TTL ±10% 抖动；回源失败直接返回错误，由阅读器自行处理
- ETag / Last-Modified → 304：Miniflux 轮询命中时近乎零成本
- 路径 Token 鉴权（`/:key/<route>` 前缀形式），未配置则公开
- RSSHub 兼容：已装配路由的路径结构与 RSSHub 一致，输出 RSS 2.0，支持 `limit` / `filter` / `filterout`
- 结构化 JSON 日志；凭证缺失/失效（`cred_missing` / `cred_expired`）单独标记
- 插件未装配不进 bundle（tree-shaking），`pnpm check:size` 审查体积
- **M1 bilibili**：`/bilibili/user/video/:uid`。bilibili 风控查的是**设备指纹**（`buvid3`/`buvid4`/`b_lsid`），不是 IP、也不需要浏览器——普通 `fetch` + 完整 Cookie 即可，`-352` 表示缺指纹（由 `getBuvid()` 补）。wbi 签名本地实现（混淆表与线上 JS 核对）；wbi key 缓存 12h、buvid 缓存 30d（Cache API）

## 环境要求

- Node ≥ 20，pnpm ≥ 10（本项目用 12.x 验证）
- 部署需 Cloudflare 账号；`pnpm test` / `pnpm dev` 无需账号

## 本地开发

```bash
pnpm install
cp .env.example .env   # 本地配置（已 gitignore）；dev 与 vitest 共用
pnpm test              # core 单测 + 插件 fixture + host 集成（真实联调默认 skip）
pnpm test:real         # 真实 API 联调（COOKIE 自动读 .env）
pnpm typecheck
pnpm dev               # wrangler dev（本地模拟 Cache API）
LOG_LEVEL=info pnpm dev # 临时开日志（或写进 .env）
pnpm check:size        # 产物体积（dry-run，当前 ~262 KiB gzip / 上限 1 MiB）
```

本地访问（`.env` 设了 `ACCESS_KEY=dev-access-key` 时）：

```
http://localhost:8787/dev-access-key/hackernews/best
```

## 部署（Cloudflare Workers）

```bash
pnpm wrangler login

# 1. 访问 token 走 secret：仓库里永远只有占位符
pnpm wrangler secret put ACCESS_KEY

# 2. 其余凭证同样走 secret（不入库）
pnpm wrangler secret put BILIBILI_COOKIE   # bilibili 路由必需
# 可选：固定 IP 出口（见 docker/proxy/README.md）
# pnpm wrangler secret put PROXY_TOKEN

# 3. 部署（会自动先构建管理页）
pnpm deploy
```

配置分两类：

- **Secret**（`wrangler secret put`，不进版本库、不进构建产物）：`ACCESS_KEY`、`BILIBILI_COOKIE`、`PROXY_TOKEN`、`PROXY_ENDPOINT`
- **`[vars]`**（`wrangler.toml`，随代码版本控制）：只有非敏感的 `LOG_LEVEL`

> 凭证纪律：仓库里只允许出现占位符（`<ACCESS_KEY>`、`change-me`、`dev-access-key`）。
> 本地开发值放 `.env`，`wrangler dev` 用到的 secret 放 `.dev.vars`，两者均已在 `.gitignore` 中。
> 判断标准：**泄露后会造成实际损害的值一律走 Secret**——`wrangler.toml` 进版本库，写进去的值都当作公开。

部署后验证：

```bash
curl -i "https://feedhub.lorlike.dpdns.org/health"
# {"status":"ok"}

curl -i "https://feedhub.lorlike.dpdns.org/<ACCESS_KEY>/hackernews/best"
# 记下 etag，再发一次带 -H "If-None-Match: <etag>" → 应得到 304
```

> **域名说明**：`tiny-feedhub.<子域>.workers.dev` 在部分地区被 DNS 污染（实测连接超时），
> 生产入口固定为自有域 `feedhub.lorlike.dpdns.org`，已在 `wrangler.toml` 的 `routes` 里声明。

## 订阅 URL（填进 Miniflux）

feed 端点只接受路径前缀形式：

```
https://feedhub.lorlike.dpdns.org/<ACCESS_KEY>/hackernews/best
https://feedhub.lorlike.dpdns.org/<ACCESS_KEY>/bilibili/user/video/206214
```

当前已装配的路由（唯一清单在 `src/routes/index.ts`）：

| 路径 | 插件包 | TTL | 凭证 |
|---|---|---|---|
| `/hackernews/best` | plugin-hackernews | 默认 1800 | 无 |
| `/bilibili/user/video/:uid` | plugin-bilibili | 3600 | `BILIBILI_COOKIE` |

已订 UID：`206214`（灵茶山艾府）、`3546765536004490`（阳子YoungZi）。

`?key=` 不被 feed 端点接受——把 key 放 query 会留在日志与 Referer 里。

**路由管理页**：访问站点根路径 `/`（旧链接 `/admin` 会 302 过去）。页面由 **Cloudflare Access** 保护：未登录会先跳转 IdP，策略复用账号里已有的 `Login`（仅允许本人邮箱）。登录后即可查看已装配路由（名称/路径/TTL/凭证状态/固定 IP 状态）；每行右侧的「复制链接」可直接生成订阅 URL —— 路径带 `:param` 的路由会弹窗收集参数（如 bilibili 的 `uid`），填完再复制，链接已包含 `ACCESS_KEY` 前缀与 URL 编码。弹窗里的「校验 ID」会调 `/api/bili/user` 回查 bilibili 用户名与粉丝数，用来确认 ID 没填错；从剪贴板粘贴的空间链接会自动识别出 `uid`。配了代理时页面上有「测试连通性」按钮，会经代理真实出网并显示出口 IP。

Access 应用名 `tiny-feedhub`（Zero Trust → Access → Applications），策略复用账号里已有的 `Login`（仅允许本人邮箱）。对以下路径配了 public 覆盖（否则 Miniflux 会被登录页拦住）：`/health`、`/favicon.ico`、`/favicon.svg`、`/<ACCESS_KEY>/*`。**轮换 `ACCESS_KEY` 时记得同步改这条覆盖路径**，否则 feed 会开始被 Access 拦截。

## HTTP 语义

| 状态码 | 含义 | 客户端应对 |
|---|---|---|
| 200 | 正常，`application/rss+xml; charset=utf-8` | — |
| 304 | `If-None-Match` 命中（含 `*` 通配与弱验证器 `W/`） | — |
| 403 | Token 缺失或错误（有意不区分，防探测） | 检查订阅 URL 中的 key |
| 404 | 路由未装配或拼写错误 | 确认 `src/routes/index.ts` |
| 429 | 上游风控拦截（bilibili 412/-412/-352）且重试无效 | 稍后重试；持续失败检查 Cookie 设备指纹 |
| 502 | 上游失败且无旧缓存可回退 | 稍后自动恢复（有旧值时返回 200 + `X-Tiny-Feedhub-Stale: 1`） |
| 503 | `cred_missing` / `cred_expired`（凭证缺失/失效） | 查看日志标记，更换 Cookie |

**2xx 响应**带 `etag` 与 `last-modified`。304 按 Hono etag 白名单保留头（含 `cache-control`）。不支持 `If-Modified-Since`——Miniflux 等主流阅读器同时发 INM，不受影响。4xx/5xx 为纯文本 body，不带缓存头。

## 配置参考

| 配置 | 提供方式 | 说明 |
|---|---|---|
| `ACCESS_KEY` | **Secret** | 访问 token；未设置 = 公开。仓库中只出现 `<ACCESS_KEY>` 占位符 |
| `PROXY_ENDPOINT` | **Secret** | 固定 IP 转发服务端点；未配置则所有路由走默出口 |
| `BILIBILI_COOKIE` | **Secret** | bilibili 路由必需。关键字段是设备指纹 `buvid3` / `buvid4` / `b_lsid`（缺了返回 `-352`）；`SESSDATA` 仅供私有内容 |
| `PROXY_TOKEN` | **Secret** | 转发服务的鉴权 TOKEN（可选） |

判断标准：**泄露后会造成实际损害的值放 Secret**。`wrangler.toml` 进版本库，写进去的值都当作公开。

自查命令（脚本内直接复用 `.env` 的值，不在 shell 历史里留明文）：

```bash
K=$(grep '^ACCESS_KEY=' .env | cut -d= -f2-)
git grep -nF -- "$K" -- .          # 当前仓库内容
git log --all -S"$K" --oneline     # 历史中是否入过库
```

输出应为空。如果命中的是 `lorlike.dpdns.org` 这类文档串，说明 key 选了可被猜出的词——能搜到就等于泄漏，应换成随机值（`openssl rand -hex 16`）。

## 免费额度预算（个人规模）

- **请求数**：Miniflux 每 15 分钟轮询 × 20 源 ≈ 2k/天，免费额度 100k/天，充裕。
- **缓存**：只用 Cache API，免费无配额压力（不用 KV，避免 1000 写/天 的紧约束）。代价是缓存仅在单个数据中心有效，跨机房时各自回源。
- **产物体积**：约 260 KiB gzip，上限 1 MiB。

## 目录

```
src/            host：Hono app、registry、平台适配、装配入口
  http/         中间件链：resolve（鉴权+分发）/ prepare（前置校验）/ cache（缓存）/ serve-payload（304）
  feed/         FeedCache（Cache API）+ handler（回源+RSS）
  platform/     cloudflare.ts（Cache API / waitUntil / env）
  proxy/        固定 IP 转发客户端 + 连通性探活
  admin/        管理页构建产物（自动生成）
packages/core/  @tiny-feedhub/core：插件契约、fetch 封装、RSS 生成、MD5、transforms
packages/plugin-hackernews/ 路由组插件（/hackernews/best）
packages/plugin-bilibili/   路由组插件（/bilibili/user/video/:uid，wbi 签名）
admin/          管理页源码（React）
test/           host 集成测试（鉴权/缓存/304/错误透传）
```

## 许可

[MIT](./LICENSE) © 2026 lorlike
