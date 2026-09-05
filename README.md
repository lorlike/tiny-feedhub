# tiny-feedhub

轻量 RSS feed 生成服务（RSSHub 替代品），跑在 Cloudflare Workers 上，供 Miniflux 订阅。

- 需求基线：[REQUIREMENTS.md](./REQUIREMENTS.md)
- 架构蓝图：[ARCHITECTURE.md](./ARCHITECTURE.md)

## 当前状态（M0）

- pnpm workspace 单仓多包：host（部署单元）+ [`@tiny-feedhub/core`](./packages/core) + [`@tiny-feedhub/plugin-hackernews`](./packages/plugin-hackernews)
- core：两层缓存（Cache API → KV，仅回源写 KV）、fetch 封装（超时/重试）、RSS 2.0 生成、MD5（wbi 前置）、RSSHub 兼容 query（`limit` / `filter` / `filterout`）
- host：Hono app、路径 Token 鉴权（`/:key/<route>` 或 `?key=`）、ETag/Last-Modified → 304、stale-if-error、Cloudflare 适配器
- 示例插件：`/hackernews/best`（无凭证）
- Vercel 入口（`api/[[...route]].ts`）已就位但未实测（M4 验证）

## 快速开始

```bash
pnpm install
pnpm test          # 43 个测试：core 单测 + 插件 fixture + host 集成
pnpm typecheck
pnpm dev           # wrangler dev，本地模拟 KV；先 cp dev.vars.example .dev.vars
```

本地访问：`http://localhost:8787/hackernews/best`（`.dev.vars` 里设了 `ACCESS_KEY` 时用 `http://localhost:8787/dev-access-key/hackernews/best`）。

## 部署（Cloudflare）

```bash
pnpm wrangler login
pnpm wrangler kv namespace create CACHE   # 把输出的 id 填入 wrangler.jsonc
pnpm wrangler secret put ACCESS_KEY       # 自定义访问 token，防止配额被盗刷
pnpm deploy
```

Miniflux 订阅 URL 形如：

```
https://tiny-feedhub.<your-subdomain>.workers.dev/<ACCESS_KEY>/hackernews/best
```

## 添加路由（插件包）

1. 新建 `packages/plugin-<site>`：`type: module`，`peerDependencies` 指向 `@tiny-feedhub/core`，用具名导出 `definePlugin({...})` 产物
2. `src/routes/index.ts` 里显式 `import` + `registry.use(plugin, cfg?)`——这是唯一需要手动维护的路由清单
3. `pnpm check:size` 审查产物体积（未装配的包不会进入 bundle）

## 目录速览

```
src/            host：Hono app、registry、平台适配（cloudflare/vercel）、装配入口
packages/core/  @tiny-feedhub/core：插件契约、两层缓存、fetch 封装、RSS 生成、MD5
packages/plugin-hackernews/  路由组插件示例
api/            Vercel Edge 入口
test/           host 集成测试（鉴权/缓存/304/stale）
```
