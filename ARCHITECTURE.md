# tiny-feedhub 架构设计

> 本文是实施蓝图：模块划分、核心接口、数据流、缓存策略与部署形态。
> 现状与踩坑记录见下文（尤其 §9 凭证与签名），使用与部署见 [README.md](./README.md)。

## 1. 总体原则

**边界**：本项目只做 RSS feed 生成（路由分发、上游抓取、解析、缓存、RSS 输出）。不做阅读器（Miniflux 保持原样，仅改订阅 URL 域名）、不做 RSSHub 全量路由生态、不碰微博/Twitter 等未列入凭证源的复杂反爬路线。


1. **tiny**：运行时依赖只有 `hono`、`cheerio` 与 `@noble/hashes`（MD5）；RSS 2.0 生成、路由注册内置，不引重型框架。
2. **路由组 = npm 包 = 插件**：路由组（按站点划分）发布为独立 ESM 包，host 在装配入口显式 import 与配置；未装配的包不进构建产物（tree-shaking），包体积与冷启动只与已启用的路由相关。
3. **平台隔离**：`core/` 与 `routes/` 不知道自己跑在哪；平台差异全部收敛到 `platform/` 与两个入口文件。
4. **免费额度友好**：只用 Cloudflare Cache API（免费、无配额），不引入 KV；支持 304 条件请求。回源失败原样返回错误，由阅读器自行重试。
5. **精简依赖**：懒加载 + 精简依赖，冷启动快速；大页面解析与签名实现保持轻量。

## 2. 技术选型

| 项 | 选择 | 备注 |
|---|---|---|
| 运行时 | Cloudflare Workers | 单平台部署，平台能力（Cache API）同家搞定 |
| Web 框架 | Hono | 路由模式语法与 RSSHub 路径兼容 |
| HTML 解析 | cheerio | |
| RSS 生成 | 内置 builder | 纯手写 RSS 2.0：XML 转义、CDATA、RFC822 时间，用快照测试兜底 |
| MD5 | `@noble/hashes` | WebCrypto 无 MD5；密码学原语不自研，交给经审计的零依赖库（gzip +2.6KB） |
| 包管理 | pnpm（workspace 单仓多包） | host 部署单元 + `@tiny-feedhub/core` + 各路由组包 |
| 分发 | 路由组为独立 npm 包（纯 ESM） | 开发期 `workspace:*` 直连，成熟后发布 npm |
| 测试 | vitest | |
| 部署 | `wrangler deploy` | |

## 3. 请求处理流程

```mermaid
sequenceDiagram
    participant M as Miniflux
    participant W as tiny-feedhub（Hono）
    participant C as Cache API（数据中心级）
    participant U as 上游（Bilibili / 知乎…）
    M->>W: GET /:key/bilibili/user/video/:uid（带 If-None-Match）
    W->>W: resolve → prepare（Token 校验 + 路由匹配 + 缓存 key）
    W->>C: cache 中间件查缓存
    alt 新鲜命中
        C-->>W: payload（XML + ETag）
    else 未命中或已过期
        W->>U: fetch（UA/超时/重试，wbi 签名）
        U-->>W: 数据
        W->>W: feedHandler → FeedData → RSS XML + ETag
        W->>C: 写 Cache API
    end
    W-->>M: 200 XML / 304 Not Modified
```

1. **auth**：`ACCESS_KEY` 已配置时，feed 端点仅接受 `/:key/<route>` 前缀形式；未配置则全公开。管理页在根路由 `/`，其数据端点 `/api/routes`、`/api/proxy-check` 由 **Cloudflare Access** 在边缘保护（未登录 302 到 IdP），Worker 内不再做鉴权；Access 侧对 `/<ACCESS_KEY>/*`、`/health`、`/favicon.*` 配了 public 覆盖，feed 请求不受影响。
2. **路由匹配**：registry 按装配的路径模板匹配；首段若是 key 则剥离后再匹配。
3. **缓存命中**：直接进入条件请求判断，不打上游。
4. **未命中**：执行插件 `load()`，core 负责 RSS 序列化，随后写入 Cache API。
5. **条件请求**：`If-None-Match` 与缓存的 ETag 匹配 → 304，Miniflux 轮询成本最低。

## 4. 目录结构

```
tiny-feedhub/                         # pnpm workspace 单仓多包
├── pnpm-workspace.yaml
├── package.json                      # host：部署单元（private，不发布）
├── tsconfig.json
├── vitest.config.ts
├── .env                              # 本地配置（dev 与 vitest 共用）
├── src/                              # host 层：唯一知道「跑在哪个平台」的代码
│   ├── index.ts                      # Workers 入口：导出 fetch handler
│   ├── app.ts                        # createApp(registry)：中间件链组装
│   ├── registry.ts                   # 注册器（复用 Hono 匹配）：装配、Token 剥离、Secrets 校验
│   ├── platform/
│   │   └── cloudflare.ts             # Cache API / waitUntil / env
│   └── routes/
│       └── index.ts                  # ★ 装配入口：import npm 插件包 + registry.use(...)
├── packages/
│   ├── core/                         # @tiny-feedhub/core：零 hono 依赖
│   │   ├── package.json
│   │   └── src/
│   │       ├── types.ts              # FeedData / RoutePlugin / RouteContext / RuntimeEnv…
│   │       ├── cache.ts              # 缓存 + freshness 判定
│   │       ├── upstream.ts           # fetch 封装：UA/超时/重试/每站点默认头
│   │       ├── feed.ts               # RSS 2.0 生成器（零依赖）
│   │       ├── md5.ts                # MD5 薄封装（@noble/hashes，wbi/ETag 依赖）
│   │       ├── errors.ts             # 错误类型 → HTTP 状态映射
│   │       └── logger.ts             # 结构化日志
│   └── plugin-bilibili/              # @tiny-feedhub/plugin-bilibili（路由组 = 一个包）
│       ├── package.json              # peerDependencies: @tiny-feedhub/core
│       ├── src/
│       │   ├── index.ts              # 具名导出各插件
│       │   ├── user-video.ts         # satisfies RoutePlugin
│       │   └── wbi.ts                # wbi 签名（包内私有，不导出）
│       └── test/                     # 包内 fixture 测试
└── test/                             # host 层测试（缓存/304/403/错误透传链路）
```

> 注：M0 落地的 `packages/` 下为 `core` 与 `plugin-hackernews`；`plugin-bilibili`、`plugin-zhihu` 为 M1/M2 规划。插件包的编写规范见 [docs/plugin-guide.md](./docs/plugin-guide.md)。

## 5. 核心接口（均由 `@tiny-feedhub/core` 导出）

### 5.1 数据模型（`packages/core/src/types.ts`）

```ts
export interface FeedItem {
  title: string;
  link: string;
  guid?: string;
  pubDate?: Date;
  description?: string;   // HTML 片段，由 core 统一转义/CDATA
  author?: string;
}

export interface FeedData {
  title: string;
  link: string;
  description?: string;
  items: FeedItem[];
}
```

### 5.2 插件契约（`packages/core/src/types.ts`）

插件只负责「把上游变成 FeedData」，其余（缓存、序列化、鉴权）全部由 core 承担：

```ts
export interface RouteConfig {
  ttl?: number;              // 覆盖默认缓存秒数
  vars?: Record<string, string>;  // 静态参数：同一插件多实例挂载用
}

export interface RouteContext {
  params: Record<string, string>;
  query: URLSearchParams;
  cfg: RouteConfig;
  env: RuntimeEnv;
  fetch: UpstreamFetch;                          // 带 UA/超时/重试
  parseHtml: (res: Response) => Promise<CheerioAPI>;
  log: Logger;
}

export interface RoutePlugin {
  name: string;             // 缓存 key 前缀，如 'bilibili/user-video'
  path: string;             // Hono 风格：'/bilibili/user/video/:uid'
  ttl?: number;             // 插件默认 TTL（被 RouteConfig 覆盖）
  needSecrets?: string[];   // 声明所需凭证，装配时校验
  needFixedIp?: boolean;    // 声明需要固定出口 IP（配了代理才生效，未配则降级）
  load: (ctx: RouteContext) => Promise<FeedData>;
}
```

### 5.3 平台抽象（`packages/core/src/types.ts` + host `src/platform/`）

```ts
export interface RuntimeEnv {
  secrets: Record<string, string | undefined>;
  cache: CacheLike | null;        // Cache API（数据中心级）
  waitUntil(p: Promise<unknown>): void;
  renderer: Renderer | null;
}

export interface CacheLike {
  get(key: string): Promise<Response | undefined>;
  put(key: string, res: Response): Promise<void>;
}

export interface Renderer {
  render(url: string): Promise<string>;   // 返回渲染后的 HTML
}

export interface UpstreamFetch {
  (input: string, init?: RequestInit & { timeoutMs?: number; retries?: number }): Promise<Response>;
}
```

## 6. 插件系统与装配（路由组 = npm 包）

路由组按站点划分为独立 npm 包（`@tiny-feedhub/plugin-bilibili`、`@tiny-feedhub/plugin-zhihu`…），**包的具名导出就是插件**。硬性依赖纪律：插件包只 peer 依赖 `@tiny-feedhub/core`，禁止 import host 层与 hono；fetch、HTML 解析、缓存、Secrets 等运行时能力全部经 `RouteContext` 注入——这条纪律是插件包可独立分发、可单测的前提。

装配入口是唯一需要手动维护的路由清单：

```ts
// src/routes/index.ts
import { createRegistry } from '@/registry';
import { userVideo, article } from '@tiny-feedhub/plugin-bilibili';
import { collection as zhihuCollection } from '@tiny-feedhub/plugin-zhihu';

export const registry = createRegistry();

registry.use(userVideo, { ttl: 1800 });
registry.use(zhihuCollection, { vars: { cid: '27928705' } }); // 同插件多实例
registry.use(zhihuCollection, { vars: { cid: '43701273' } });
```

依赖方向（单向，禁止反向）：

```
host（部署单元）──▶ @tiny-feedhub/plugin-* ──peer──▶ @tiny-feedhub/core
```

- **注册**：`registry.use(plugin, cfg?)` 展开插件路径上的静态参数（`vars`）并注册到 Hono 路由表；`name + vars + path 参数` 共同构成缓存 key。
- **匹配与 Token**：registry 落在 host 层（`src/registry.ts`），路径模板匹配为自实现（按段比较 + `:param` 提取），Hono 仅承载中间件、错误处理与单一 catch-all 路由——core 因此保持零 hono 依赖。`ACCESS_KEY` 存在时剥离首段作为 token，其余路径参与匹配；未配置时直接按完整路径匹配。鉴权通过后才能进入 handler。
- **校验**：registry 提供 `validateEnv(env)`，启动/请求时对 `needSecrets` 做存在性检查，缺失则记 `cred_missing` 日志并让该路由返回 503，而不是让整站挂掉。
- **tree-shaking**：插件包统一 ESM（`"type": "module"`），装配入口用具名导入只引启用的插件；未 import 的包/导出物理上不进 bundle。
- **版本与发布**：core 接口严格 semver；插件包以 `peerDependencies: { "@tiny-feedhub/core": "^x.y.z" }` 声明兼容区间。开发期一律 `workspace:*` 直连，不发布也能完整开发；包稳定后 `pnpm publish` 到 npm（changesets 管版本），装配入口零改动。

## 7. 缓存设计

- **key**：`feed:v1:{name}:{排序后的 path 参数}{归一化的 limit/filter}`。
- **单层**：只用 Cache API（`caches.default`）。免费、无配额压力，但**仅在单个数据中心有效**——跨机房时各自回源。
- **不用 KV 的原因**：KV 写入免费额度 1000/天，20 源 / 30 分钟 TTL 就要 ≈ 960 写/天，贴着上限。Cache API 没有这个问题。
- **自描述 freshness**：值为 `{ xml, etag, fetchedAt, expiresAt }` JSON；新鲜度由 `expiresAt` 判定。
- **时钟同源**：TTL 过期时间由 `expiresAt` 单点决定，不再有 max-age 与 expiresAt 各算各的问题。
- **TTL 抖动**：`expiresAt` 加 ±10% 抖动防集中过期。
- **错误透传**：回源失败时原样抛出上游错误（502/429/503…），由阅读器自行处理重试。handler 通过 `c.set('payloadError')` 上报失败而非直接 throw——Hono 的 `onError` 触发后中间件已无法补充结构化日志，这里先记日志（含路由名与原因）再抛出。
- **304**：Hono 内置 `etag()` 中间件处理 `If-None-Match`（含 `*` 通配与 `W/` 弱验证器）。它复用响应里已有的 `etag` header——该值在回源时用 XML 的 MD5 算好存进 `CachePayload`，命中时不做任何哈希。304 按 Hono 白名单保留头（`cache-control` / `etag` 等）；`last-modified` 与 stale 标记不出现在 304 上（RFC 7232 不要求，stale 语义也与 304 无关）。
- **不支持 `If-Modified-Since`**：实测 Miniflux 轮询时同时发 INM，IMS 单独支持只会增加代码而没有收益。只发 IMS 的客户端得到 200（内容仍正确）。

## 8. 运行时适配

| 能力 | Cloudflare Workers |
|---|---|
| 入口 | `src/index.ts` 导出 fetch handler |
| 缓存 | `caches.default`（Cache API，数据中心级） |
| 配置注入 | `wrangler.toml` 的 `[vars]`（非敏感）+ `wrangler secret put`（敏感），本地统一走 `.env` |
| `waitUntil` | `c.executionCtx.waitUntil` |

- 适配器在 `src/platform/cloudflare.ts` 构造 `RuntimeEnv`，每个请求惰性构造（Cache API 无状态），业务代码无感知。
- `wrangler.toml` 要点：`compatibility_flags = ["nodejs_compat"]`、`[assets]`、`[vars]`。无需 KV namespace。

## 9. 凭证与签名

- 配置来源分两层（Workers 侧都注入到同一个 `env`，代码无需区分）：
  - **Secret**（`wrangler secret put`，不入库、不进构建产物）：`ACCESS_KEY`、`BILIBILI_COOKIE`、`PROXY_TOKEN`、`PROXY_ENDPOINT`。改动即时生效。
  - **`[vars]`**（`wrangler.toml`，进版本库）：只有非敏感的 `LOG_LEVEL`。改动需重新 deploy。
- 仓库中只允许出现占位符；真实值只能存在于 Cloudflare Secret 与本地 `.env` / `.dev.vars`（两者已 gitignore）。
- 本地开发用 `.env`（wrangler dev 与 vitest 共用），无需区分两类。
- **Bilibili wbi**：插件包内私有模块 `packages/plugin-bilibili/src/wbi.ts`。key 从 nav 接口获取，按 mixinKeyEncTab 重排后与 MD5 组合签名；wbi key 与 buvid 缓存在 Cache API（12h / 30d）。
- **Bilibili 端点选择**：`recArchivesByKeywords` 已废弃（恒 `-400`）；投稿列表走 `/x/space/wbi/arc/search` + 最小参数（`mid`/`ps`/`tid`/`pn`/`keyword`/`order=pubdate`/`platform=web`/`web_location=1550101`/`order_avoided=true`），`dm_img_*` 不需要。
- **wbi 实现校验**：混淆表与线上 `bili-header.umd.js` 提取的表逐位核对；MD5 用 `@noble/hashes`（不自研密码学原语），`md5.test.ts` 保留对 `node:crypto` 的差分测试。
- **Bilibili 风控的真实要求**（实测）：查**设备指纹**（`buvid3`/`buvid4`/`b_lsid`），本机出口下不查 IP、不需要浏览器。普通 `fetch` + 完整 Cookie 即可；`-352` = 缺指纹，由 `getBuvid()` 调 `spi` 接口补。`SESSDATA` 过期不影响公开投稿列表。
- **固定 IP 出口**：Workers 出口 IP 可能被按段封禁，故 bilibili 插件声明 `needFixedIp: true`。配了 `PROXY_ENDPOINT` 时把请求转发到自建服务（Workers 的 `fetch` 不支持自定义 dispatcher，无法走标准正向代理，故用「目标 URL 放 body」的反向代理形态）；未配则静默降级并记 warn。部署见 [docker/proxy/README.md](./docker/proxy/README.md)。
- **失效告警**：凭证类失败抛 `CredentialError`（HTTP 503），日志带 `cred_expired: true` 与路由名；Cookie 过期看日志的明确信号后手动更换。

## 10. 错误处理与可观测

| 错误 | HTTP | 场景 |
|---|---|---|
| `AuthError` | 403 | Token 缺失/不匹配（不区分两种情况，避免探测） |
| `RouteNotFound` | 404 | 未装配或拼写错误的路由 |
| `UpstreamError` | 502 | 上游网络/5xx |
| `CredentialError` | 503 | Cookie 失效 / Secrets 缺失（日志标 `cred_expired`/`cred_missing`） |
| `UpstreamRateLimited` | 429 | 上游限流；有 stale 值则回退 stale |

- **日志默认静默**：`LOG_LEVEL` 未设置或 `silent` 时零输出（生产无查看手段，也无需求）。本地调试在 `.env` 设 `LOG_LEVEL=info` 即可，`wrangler dev` 控制台会按对象多行打印：`{ level, time, route, message, cache: 'hit'|'miss', ttl, status }`。级别：`error` > `warn` > `info`。`time` 固定为 GMT+8 的 ISO 8601（`2026-12-04T21:53:14.253+08:00`）——保留偏移量，既能直读本地时间也不丢时区；Workers Logs 自带的 `$workers.timestamp` 仍是 UTC。
- **输出对象而非 JSON 字符串**：Workers Logs 会把对象的每个 key 拆成可查询/可聚合的索引字段（可按 `status`、`cache`、`route` 过滤与分组）；先 `JSON.stringify` 再打印则整行只进 `message`，只能全文匹配。同时避免把 `Error` 放进对象（会被序列化成 `{}`），堆栈单独作为 `stack` 字段传出。

## 11. 构建、测试与 CI

```jsonc
// package.json scripts
{
  "dev": "tsx watch --env-file-if-exists=.env src/index.ts",   // 本地开发
  "test": "vitest run",
  "typecheck": "tsc --noEmit",
  "start": "node --env-file-if-exists=.env src/index.ts",
  "build:admin": "vite build --config vite.admin.config.ts"  // 构建管理页
}
```

测试分层：
1. **单元**：feed 生成（XML 转义/CDATA/快照）、缓存写策略（fake CacheLike）、md5 与 wbi 签名（标准向量 + 固定 key 用例）。
2. **插件**：`load()` 吃 fixture（保存的真实 HTML/JSON 断网重放），保证解析逻辑不依赖线上。
3. **集成**：`pnpm dev` 起本地服务，脚本请求完整链路（含 304、403、stale）。

CI（GitHub Actions）：PR 跑 `pnpm -r typecheck && pnpm -r test`（workspace 全包）。可选发布 workflow：changesets 管版本 + `pnpm publish`。

## 12. 与 RSSHub 的兼容边界

- **兼容**：已装配路由的路径结构与 RSSHub 完全一致；输出 RSS 2.0；支持 query 子集 `limit`、`filter`（命中关键词）、`filterout`（排除关键词），语义与 RSSHub 相同。
- **不兼容（明确非目标）**：全量路由生态；`?mode=fulltext` 全文抓取；Atom/JSON Feed 输出（Miniflux 只需 RSS 2.0）；RSSHub 的 `/rsshub/` 路由前缀与 `rsshub://` 协议。

## 13. 实施顺序（对应里程碑）

| 里程碑 | 交付物 | 验证标准 |
|---|---|---|
| M0 骨架 ✅ | workspace + `@tiny-feedhub/core` 全部模块 + platform/cloudflare + auth/conditional + `plugin-hackernews` 示例 | 43 测试全绿；dry-run 754KiB / gzip 183KiB。线上部署与 Miniflux 端到端验证待执行（`ACCESS_KEY`、`pnpm deploy`） |
| M1 Bilibili | `bilibili/user-video`（wbi + Cookie） | 真实 UP 主订阅稳定输出，wbi key 日轮换正常 |
| M2 知乎 | 热榜/收藏夹（先无凭证实测，被墙再上 zse-96/Cookie） | 真实账号 7 天无风控 |
| M4（可选）发布 | changesets + `pnpm publish` 发 npm | 他人可在自己的 host 里 `pnpm add @tiny-feedhub/plugin-*` 直接使用 |

### 待办（未排期）

- **公众号源**：无直连方案（搜狗路线验证码风控严重），需 wewe-rss 类辅助或独立小服务，待决策。
- **管理页增强**：`CachePayload` 增加 itemCount，展示每路由缓存新鲜度；「强制刷新」按钮。
- **产物瘦身**：管理页产物 227 KiB（gzip 71 KiB）占 Worker 产物 27%，换 `preact/compat` 可降到约 12 KiB。
