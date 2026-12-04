# 插件开发指南

路由组（按站点划分，如 bilibili、zhihu）= 一个 npm 包；**包的具名导出就是插件**。加一个新路由组只需要：建包 → 写一个 `satisfies RoutePlugin` 的对象 → 在装配入口 `registry.use()`。本文以 [`packages/plugin-hackernews`](../packages/plugin-hackernews) 为参照实现。

## 1. 包骨架

```
packages/plugin-<site>/
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts        # 具名导出各插件
│   ├── <route>.ts      # satisfies RoutePlugin，一文件一路由
│   └── <私有模块>.ts    # 签名算法等包内实现，不导出
└── test/               # fixture 测试（断网可跑）
```

`package.json` 关键点：

```json
{
  "name": "@tiny-feedhub/plugin-<site>",
  "type": "module",
  "main": "./src/index.ts",
  "exports": { ".": "./src/index.ts" },
  "peerDependencies": { "@tiny-feedhub/core": "workspace:^" },
  "devDependencies": { "@tiny-feedhub/core": "workspace:^", "typescript": "^5.6.0" },
  "scripts": { "typecheck": "tsc --noEmit", "test": "vitest run" }
}
```

**硬性依赖纪律**：只 peer 依赖 `@tiny-feedhub/core`；禁止 import host 层与 hono。fetch、HTML 解析、缓存、Secrets、日志等运行时能力全部经 `RouteContext` 注入——这是插件包能独立分发、可单测的前提。

## 2. `RoutePlugin` 契约

插件就是一个普通对象，用 `satisfies RoutePlugin` 让 TS 校验字段（`satisfies` 比 `: RoutePlugin` 更好——它保留字面量类型，同时报错位置更准）。

```ts
import type { RoutePlugin } from '@tiny-feedhub/core'

export const userVideo = {
  name: 'bilibili/user-video',
  path: '/bilibili/user/video/:uid',
  ttl: 1800,
  needSecrets: ['BILIBILI_COOKIE'],
  async load(ctx) {
    // 抓取 + 解析 → FeedData
  },
} satisfies RoutePlugin
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `name` | ✅ | 缓存 key 前缀（如 `bilibili/user-video`）。**一经使用不要改动**——改它等于所有订阅者缓存立即失效 |
| `path` | ✅ | Hono 风格路径模板，`:param` 为路径参数；移植 RSSHub 时保持与 RSSHub 完全一致 |
| `ttl` | | 插件默认缓存秒数（装配时的 `cfg.ttl` 可覆盖；最终默认 1800）。反爬严的源调大 |
| `needSecrets` | | 声明所需 Secret 名。缺失时该路由 503（`cred_missing`），**不影响其他路由** |
| `needFixedIp` | | 声明需要固定出口 IP。配了 `PROXY_ENDPOINT` 时走代理；未配则**静默降级**为默认出口并记 warn，不阻塞请求 |
| `load(ctx)` | ✅ | 抓取并解析，返回 `FeedData`。只产出数据——缓存、序列化、鉴权、304 全部由 host 承担 |

## 3. `RouteContext` 能力

| 属性 | 说明 |
|---|---|
| `ctx.params` | 路径参数（已 URL 解码），如 `{ uid: '2267573' }` |
| `ctx.query` | 原始 `URLSearchParams`。`limit`/`filter`/`filterout` 由 host 统一处理，**不要在插件里重复处理**；只读自己关心的参数 |
| `ctx.cfg` | 装配时传入的配置：`ttl`、`vars`（静态参数，同插件多实例挂载用） |
| `ctx.env.secrets` | 凭证读取，如 `ctx.env.secrets.BILIBILI_COOKIE` |
| `ctx.fetch(url, init?)` | 带默认 UA、超时（15s，`timeoutMs` 可覆盖）与重试（1 次，网络错误/5xx）的 fetch |
| `ctx.parseHtml(res)` | cheerio 加载响应，返回 `CheerioAPI` |
| `ctx.log` | 结构化日志，自动带 `route` 字段：`ctx.log.info({ upstreamMs: 120 })` |

返回值 `FeedData`：

```ts
{
  title: string,          // 频道标题
  link: string,           // 频道主页
  description?: string,   // 频道描述
  items: Array<{
    title: string,
    link: string,
    guid?: string,        // 缺省用 link
    pubDate?: Date,
    description?: string, // HTML 片段
    author?: string,
  }>,
}
```

**转义分工**：`title`/`link`/`author` 由 core 统一做 XML 转义，插件传原始文本即可；`description` 是 HTML 片段，序列化时整体 CDATA 包裹（`]]>` 会被安全拆分），插件**保持原始 HTML、不要自己转义**。

## 4. 凭证

1. 在插件里声明 `needSecrets: ['BILIBILI_COOKIE']`；
2. 部署侧 `pnpm wrangler secret put BILIBILI_COOKIE`；
3. `load()` 内检测到 Cookie 失效时主动抛错，日志会带明确标记：

```ts
import { CredentialError } from '@tiny-feedhub/core'

if (!ctx.env.secrets.BILIBILI_COOKIE) throw new CredentialError('bilibili cookie missing', 'missing')
// 解析/请求中发现登录态失效：
throw new CredentialError('bilibili cookie expired', 'expired')
```

两者都返回 503，日志字段分别为 `cred_missing: true` / `cred_expired: true`，看到后者即手动更换 Secret。

## 5. 测试模式

fixture + 假 ctx，断网可跑（完整示例见 [`packages/plugin-hackernews/test/best.test.ts`](../packages/plugin-hackernews/test/best.test.ts)）：

```ts
import { createLogger, type RouteContext, type RuntimeEnv } from '@tiny-feedhub/core'
import { best } from '../src/index'

const env: RuntimeEnv = { secrets: {}, cache: null, waitUntil: () => {}, upstream: null }

function makeCtx(overrides?: Partial<RouteContext>): RouteContext {
  return {
    params: {},
    query: new URLSearchParams(),
    cfg: {},
    env,
    fetch: vi.fn(),                       // 用 mock 返回保存的 fixture
    parseHtml: async () => { throw new Error('unused') },
    log: createLogger({ test: 'plugin' }),
    ...overrides,
  }
}

it('builds FeedData', async () => {
  const feed = await best.load(makeCtx({ fetch: fetchJson as unknown as RouteContext['fetch'] }))
  expect(feed.items[0]).toMatchObject({ title: 'Foo & Bar', link: 'https://example.com/a' })
})
```

建议覆盖：正常解析、可选字段缺省、`limit` 等自有 query 参数的行为。

**vitest 陷阱**：`Response` 的 body 只能读一次。重试类用例用 `mockImplementation` 每次返回新的 `Response`，否则第二次断言拿到空 body。

## 6. 装配与体积

```ts
// src/routes/index.ts —— 唯一需要手动维护的路由清单
import { createRegistry } from '../registry'
import { userVideo } from '@tiny-feedhub/plugin-bilibili'

export const registry = createRegistry()
registry.use(userVideo, { ttl: 1800 })
```

- **具名导入**只引启用的插件：未 import 的包物理上不进 bundle；
- `pnpm check:size` 审查产物体积；
- 同一插件多实例挂载（`vars` 参与缓存 key）：

```ts
import { collection } from '@tiny-feedhub/plugin-zhihu'
registry.use(collection, { vars: { cid: '27928705' } })
registry.use(collection, { vars: { cid: '43701273' } })
```

## 7. 上线检查清单

- [ ] `path` 与 RSSHub 一致（移植场景），`name` 稳定（缓存 key 语义）
- [ ] `ttl` 与上游友好度匹配（反爬严的源 ≥ 3600；KV 写配额见 README）
- [ ] 需要凭证的源声明了 `needSecrets`，失效路径抛 `CredentialError`
- [ ] fixture 测试通过（`pnpm test`）
- [ ] `pnpm typecheck` + `pnpm check:size` 无异常增长
