# tiny-feedhub 架构设计

> 需求基线见 [REQUIREMENTS.md](./REQUIREMENTS.md)。本文是实施蓝图：模块划分、核心接口、数据流、缓存策略与双平台部署形态。

## 1. 总体原则

1. **tiny**：运行时依赖只有 `hono` 与 `cheerio`；RSS 2.0 生成、MD5（wbi 用）、路由注册全部内置，不引重型框架。
2. **路由组 = npm 包 = 插件**：路由组（按站点划分）发布为独立 ESM 包，host 在装配入口显式 import 与配置；未装配的包不进构建产物（tree-shaking），包体积与冷启动只与已启用的路由相关。
3. **平台隔离**：`core/` 与 `routes/` 不知道自己跑在哪；平台差异全部收敛到 `platform/` 与两个入口文件。
4. **免费额度友好**：Cache API 打头，KV 只在真正回源时写入，支持 304 条件请求与 stale-if-error 兜底。

## 2. 技术选型

| 项 | 选择 | 备注 |
|---|---|---|
| 运行时 | Cloudflare Workers（主）／Vercel Edge（副） | |
| Web 框架 | Hono | 双端一等支持，路由模式语法与 RSSHub 路径兼容 |
| HTML 解析 | cheerio（`nodejs_compat`） | 若 parse5 在 Workers 有兼容问题，退到 htmlparser2 模式或 linkedom |
| RSS 生成 | 内置 builder | 纯手写 RSS 2.0：XML 转义、CDATA、RFC822 时间，用快照测试兜底 |
| MD5 | js-md5 或内置纯 JS 实现 | WebCrypto 无 MD5；实现必须过标准测试向量 |
| 包管理 | pnpm（workspace 单仓多包） | host 部署单元 + `@tiny-feedhub/core` + 各路由组包 |
| 分发 | 路由组为独立 npm 包（纯 ESM） | 开发期 `workspace:*` 直连，成熟后发布 npm |
| 测试 | vitest | |
| 部署 | wrangler ／ vercel CLI | GitHub Actions 双端自动部署 |

## 3. 请求处理流程

```mermaid
sequenceDiagram
    participant M as Miniflux
    participant W as Worker（Hono）
    participant C as Cache API / KV
    participant U as 上游（Bilibili / 知乎…）
    M->>W: GET /:key/bilibili/user/video/:uid（带 If-None-Match）
    W->>W: Token 校验 + 路由匹配（registry）
    W->>C: 查 L1（Cache API）
    alt L1 命中
        C-->>W: XML + ETag
    else L1 未命中
        W->>C: 查 L2（KV，自描述 freshness）
        alt L2 新鲜
            C-->>W: payload → 回填 L1（不写 KV）
        else L2 未命中/过期
            W->>U: fetch（UA/超时/重试，wbi 签名）
            U-->>W: 数据
            W->>W: 插件 handler → FeedData → RSS XML
            W->>C: 写 L1；waitUntil 异步写 L2（唯一写 KV 的时机）
        end
    end
    W-->>M: 200 XML / 304 Not Modified
```

1. **auth 中间件**：`ACCESS_KEY` 已配置时，仅接受 `/:key/<route>` 前缀或 `?key=`；未配置则全公开。
2. **路由匹配**：registry 按装配的路径模板匹配；首段若是 key 则剥离后再匹配。
3. **缓存命中**：直接进入条件请求判断，不打上游。
4. **未命中**：执行插件 `load()`，core 负责 RSS 序列化，命中后写两层缓存。
5. **条件请求**：`If-None-Match` 与缓存的 ETag 匹配 → 304，Miniflux 轮询成本最低。

## 4. 目录结构

```
tiny-feedhub/                         # pnpm workspace 单仓多包
├── pnpm-workspace.yaml
├── package.json                      # host：部署单元（private，不发布）
├── tsconfig.json
├── vitest.config.ts
├── wrangler.jsonc                    # Cloudflare 配置（主平台）
├── vercel.json                       # Vercel 配置（副平台）
├── .dev.vars                         # wrangler dev 本地 Secrets
├── api/
│   └── [[...route]].ts               # Vercel Edge 入口：handle(createApp(registry))
├── src/                              # host 层：唯一知道「跑在哪个平台」的代码
│   ├── index.ts                      # Workers 入口：导出 fetch handler
│   ├── app.ts                        # createApp(registry)：auth → 路由分发 → 条件请求
│   ├── registry.ts                   # 注册器（复用 Hono 匹配）：装配、Token 剥离、Secrets 校验
│   ├── platform/
│   │   ├── cloudflare.ts             # KV binding / Cache API / waitUntil / Browser Rendering
│   │   └── vercel.ts                 # 内存 L1 / process.env / Upstash（可选）
│   ├── middleware/
│   │   ├── auth.ts                   # Token（/:key 前缀 或 ?key=）
│   │   └── conditional.ts            # ETag / Last-Modified → 304
│   └── routes/
│       └── index.ts                  # ★ 装配入口：import npm 插件包 + registry.use(...)
├── packages/
│   ├── core/                         # @tiny-feedhub/core：零 hono 依赖
│   │   ├── package.json
│   │   └── src/
│   │       ├── types.ts              # FeedData / RoutePlugin / RouteContext / RuntimeEnv…
│   │       ├── plugin.ts             # definePlugin
│   │       ├── cache.ts              # 两层缓存 + freshness 判定 + stale-if-error
│   │       ├── upstream.ts           # fetch 封装：UA/超时/重试/每站点默认头
│   │       ├── feed.ts               # RSS 2.0 生成器（零依赖）
│   │       ├── md5.ts                # 纯 JS MD5（wbi 依赖）
│   │       ├── errors.ts             # 错误类型 → HTTP 状态映射
│   │       └── logger.ts             # 结构化日志
│   └── plugin-bilibili/              # @tiny-feedhub/plugin-bilibili（路由组 = 一个包）
│       ├── package.json              # peerDependencies: @tiny-feedhub/core
│       ├── src/
│       │   ├── index.ts              # 具名导出各插件
│       │   ├── user-video.ts         # definePlugin({...})
│       │   └── wbi.ts                # wbi 签名（包内私有，不导出）
│       └── test/                     # 包内 fixture 测试
└── test/                             # host 层测试（缓存/304/403/stale 链路）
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

### 5.2 插件（`packages/core/src/plugin.ts`）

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
  renderPage?: (url: string) => Promise<string>; // 未配置渲染后端时为 undefined
  log: Logger;
}

export interface RoutePlugin {
  name: string;             // 缓存 key 前缀，如 'bilibili/user-video'
  path: string;             // Hono 风格：'/bilibili/user/video/:uid'
  ttl?: number;             // 插件默认 TTL（被 RouteConfig 覆盖）
  needSecrets?: string[];   // 声明所需凭证，装配时校验
  needRender?: boolean;     // 声明需要渲染后端
  load: (ctx: RouteContext) => Promise<FeedData>;
}

export function definePlugin(p: RoutePlugin): RoutePlugin { return p; }
```

### 5.3 平台抽象（`packages/core/src/types.ts` + host `src/platform/`）

```ts
export interface RuntimeEnv {
  secrets: Record<string, string | undefined>;
  cache: CacheLike | null;        // L1：Workers=Cache API，Vercel=内存 Map
  kv: KVLike | null;              // L2：Workers=KV binding；Vercel=null
  waitUntil(p: Promise<unknown>): void;
  renderer: Renderer | null;
}

export interface CacheLike {      // L1：Workers=Cache API，Vercel=进程内 Map
  get(key: string): Promise<Response | undefined>;
  put(key: string, res: Response): Promise<void>;
}

export interface KVLike {         // L2：仅 miss 回源后写入
  get(key: string): Promise<string | null>;
  put(key: string, value: string, ttlSeconds: number): Promise<void>;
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
- **匹配与 Token**：registry 落在 host 层（`src/registry.ts`），路径模板匹配为自实现（按段比较 + `:param` 提取），Hono 仅承载中间件、错误处理与单一 catch-all 路由——core 因此保持零 hono 依赖。先按完整路径匹配；未命中且 `ACCESS_KEY` 存在时，剥离首段作为 key 再匹配。鉴权通过后才能进入 handler。
- **校验**：registry 提供 `validateEnv(env)`，启动/请求时对 `needSecrets` 做存在性检查，缺失则记 `cred_missing` 日志并让该路由返回 503，而不是让整站挂掉。
- **tree-shaking**：插件包统一 ESM（`"type": "module"`），装配入口用具名导入只引启用的插件；未 import 的包/导出物理上不进 bundle；`wrangler deploy --dry-run --outdir` 审查产物体积。
- **版本与发布**：core 接口严格 semver；插件包以 `peerDependencies: { "@tiny-feedhub/core": "^x.y.z" }` 声明兼容区间。开发期一律 `workspace:*` 直连，不发布也能完整开发；包稳定后 `pnpm publish` 到 npm（changesets 管版本），装配入口零改动。

## 7. 缓存设计

- **key**：`feed:v1:{name}:{排序后的 path 参数}{归一化的 limit/filter}`。
- **两层**：L1 Cache API（免费、无配额压力、per-colo）→ L2 KV（持久、全局）。L1 命中不触碰 KV。
- **自描述 freshness**：KV 值为 `{ xml, etag, fetchedAt, expiresAt }` JSON；KV 硬 TTL 设 7 天仅作回收，新鲜度由代码按 `expiresAt` 判定 —— 这是 stale-if-error 的前提。
- **写策略**：KV 只在「L1、L2 均未命中并完成回源」时通过 `waitUntil` 异步写入；TTL 加 ±10% 抖动防集中过期。按 20 源 / 30 分钟 TTL 估算 ≈ 960 写/天，贴着免费额度 1000/天，故默认 TTL 建议 ≥ 30 分钟，可在装配时按路由调大。
- **stale-if-error**：回源失败时若 L2 存在旧值（无论是否过期），返回旧值并加 `X-Tiny-Feedhub-Stale: 1`；完全无旧值才抛 502。
- **304**：`conditional` 中间件用缓存里的 `etag`（XML 的 MD5）与 `Last-Modified`（fetchedAt）响应 `If-None-Match` / `If-Modified-Since`。

## 8. 平台适配

| 能力 | Cloudflare（主） | Vercel（副） |
|---|---|---|
| 入口 | `src/index.ts` 导出 fetch handler | `api/[[...route]].ts` + `handle(app)`，`runtime = 'edge'` |
| L1 缓存 | `caches.default`（Cache API） | 模块级 `Map`（实例生命周期，短暂但聊胜于无） |
| L2 KV | KV binding `CACHE` | 无；可选 Upstash REST（`env.UPSTASH_*` 存在才启用） |
| Secrets | `wrangler secret put` | 项目环境变量 |
| `waitUntil` | `c.executionCtx.waitUntil` | Edge 无 waitUntil → 降级为直接 await（写 KV 场景在 Vercel 本就不存在） |
| 渲染 | Browser Rendering binding（可选启用） | 仅 `RENDERER_ENDPOINT`（Browserless / 自建）可用 |

- 适配器从 `c.env` / `c.executionCtx`（Workers）或 `process.env`（Vercel）惰性构造 `RuntimeEnv`，业务代码无感知。
- `wrangler.jsonc` 要点：`compatibility_flags: ["nodejs_compat"]`、`kv_namespaces` 绑定 `CACHE`、可选 `browser` binding（需要渲染的路由上线时再开）。

## 9. 凭证与签名

- Secrets 命名约定：`ACCESS_KEY`、`BILIBILI_COOKIE`、`ZHIHU_COOKIE`、`RENDERER_ENDPOINT`/`RENDERER_TOKEN`。
- **Bilibili wbi**：插件包内私有模块 `packages/plugin-bilibili/src/wbi.ts`。key 从 nav 接口获取，按 mixinKeyEncTab 重排后与 MD5 组合签名；wbi key 按「当日到期」缓存在 KV（key 每日轮换，缓存读写各 1 次/天，配额可忽略）。
- **失效告警**：凭证类失败抛 `CredentialError`（HTTP 503），日志带 `cred_expired: true` 与路由名；Cookie 过期靠 `wrangler tail` / 日志台看到明确信号后手动更换。

## 10. 渲染后端（src/browser/ 独立模块）

- 接口：`Renderer.render(url, opts?) → 渲染后文本`，`opts.cookies` 由插件从 Secrets 传入，渲染器负责注入浏览器上下文（Cookie domain 取注册域——gaia 挑战需要跨子域 Cookie，host-only 会导致 -352）。
- 驱动可插拔，`createRenderer(secrets)` 按配置自动选择：
  - **browserless**：自建 Playwright/Puppeteer Docker 服务（ghcr.io/browserless/chromium 等）的标准 `POST {endpoint}/content` 契约；`RENDERER_ENDPOINT`（+可选 `RENDERER_TOKEN`）即启用，配置后优先于 CF 驱动。Worker→自建服务需公网可达且 HTTPS（可用 Cloudflare Tunnel）。
  - **cf-browser-rest**：Cloudflare Browser Rendering REST（免费计划每天 10 分钟浏览器时间、1 次/10s 限流，驱动内部重试消化 2001）。
  - `RENDERER_DRIVER=browserless|cf-browser-rest|off` 显式覆盖；都未配置 → `null`。
- `needRender: true` 的插件在 `env.renderer === null` 时直接抛 `RenderUnavailable`（503），错误信息说明如何配置，绝不让请求挂在无限等待上。
- 渲染路由的 TTL 必须显式设长（渲染成本高），并在 `upstream` 层施加更紧的超时。
- 插件侧双路径策略（以 bilibili 为例）：`ctx.renderPage` 存在（配置了渲染器）→ 渲染路径；否则自动降级为直连 fetch 路径（适用于本机 dev 等未被 bilibili WAF 封锁的出口）。

## 11. 错误处理与可观测

| 错误 | HTTP | 场景 |
|---|---|---|
| `AuthError` | 403 | Token 缺失/不匹配（不区分两种情况，避免探测） |
| `RouteNotFound` | 404 | 未装配或拼写错误的路由 |
| `UpstreamError` | 502 | 上游网络/5xx，且无 stale 值可回退 |
| `CredentialError` | 503 | Cookie 失效 / Secrets 缺失（日志标 `cred_expired`/`cred_missing`） |
| `RenderUnavailable` | 503 | 需要渲染但后端未配置 |
| `UpstreamRateLimited` | 429 | 上游限流；有 stale 值则回退 stale |

日志统一 JSON：`{ route, params, cache: 'l1'|'l2'|'miss'|'stale', upstreamMs, status, cred_expired? }`。开发期 `wrangler tail`，线上看 Workers 日志台。

## 12. 构建、测试与 CI

```jsonc
// package.json scripts
{
  "dev": "wrangler dev",            // 本地主开发流（miniflare）
  "dev:vercel": "vercel dev",
  "test": "vitest run",
  "typecheck": "tsc --noEmit",
  "deploy": "wrangler deploy",
  "check:size": "wrangler deploy --dry-run --outdir dist"  // 审查产物体积
}
```

测试分层：
1. **单元**：feed 生成（XML 转义/CDATA/快照）、缓存写策略（fake KV/L1）、md5 与 wbi 签名（标准向量 + 固定 key 用例）。
2. **插件**：`load()` 吃 fixture（保存的真实 HTML/JSON 断网重放），保证解析逻辑不依赖线上。
3. **集成**：`wrangler dev` 起本地服务，脚本请求完整链路（含 304、403、stale）。

CI（GitHub Actions）：PR 跑 `pnpm -r typecheck && pnpm -r test`（workspace 全包）；main 合入后 job 1 `wrangler deploy`、job 2 `vercel deploy --prod`（两个 job 独立失败隔离）。可选发布 workflow：changesets 管版本 + `pnpm publish`。

## 13. 与 RSSHub 的兼容边界

- **兼容**：已装配路由的路径结构与 RSSHub 完全一致；输出 RSS 2.0；支持 query 子集 `limit`、`filter`（命中关键词）、`filterout`（排除关键词），语义与 RSSHub 相同。
- **不兼容（明确非目标）**：全量路由生态；`?mode=fulltext` 全文抓取；Atom/JSON Feed 输出（Miniflux 只需 RSS 2.0）；RSSHub 的 `/rsshub/` 路由前缀与 `rsshub://` 协议。

## 14. 实施顺序（对应里程碑）

| 里程碑 | 交付物 | 验证标准 |
|---|---|---|
| M0 骨架 ✅ | workspace + `@tiny-feedhub/core` 全部模块 + platform/cloudflare + auth/conditional + `plugin-hackernews` 示例 | 43 测试全绿；dry-run 754KiB / gzip 183KiB。线上部署与 Miniflux 端到端验证待执行（KV 创建、`ACCESS_KEY`、`pnpm deploy`） |
| M1 Bilibili | `bilibili/user-video`（wbi + Cookie） | 真实 UP 主订阅稳定输出，wbi key 日轮换正常 |
| M2 知乎 | 热榜/收藏夹（先无凭证实测，被墙再上 zse-96/Cookie） | 真实账号 7 天无风控 |
| M3 渲染 | Renderer 接入（按实际源需要） | needRender 路由可用且未配置时优雅降级 |
| M4 双端 | platform/vercel + CI | Vercel Edge 全链路可用（渲染/KV 特性按降级表） |
| M5（可选）发布 | changesets + `pnpm publish` 发 npm | 他人可在自己的 host 里 `pnpm add @tiny-feedhub/plugin-*` 直接使用 |
