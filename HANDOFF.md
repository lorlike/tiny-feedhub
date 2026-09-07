# HANDOFF — 交接文档

> 给下一个开发会话的完整上下文。最后更新：2026-09-07（main @ ac1b816，工作区干净，81 测试全绿）。
> 新会话建议先读本文件，再按需查阅文档地图中的专项文档。

## 1. 一句话现状

tiny-feedhub（RSSHub 的 serverless 替代，TypeScript + Hono，pnpm workspace 单仓多包）已完成：
**M0 骨架 + M1 bilibili 路由（经浏览器渲染）+ 独立渲染模块 src/browser + 路由管理页**，
全部部署在 Cloudflare Workers 线上并端到端验证。Miniflux 端只需改订阅 URL 域名即可替换 RSSHub。

## 2. 文档地图

| 文件 | 内容 |
|---|---|
| REQUIREMENTS.md | 需求基线与决策记录（含公众号风险 R1） |
| ARCHITECTURE.md | 架构蓝图：模块/接口/缓存/渲染（§10）/错误表/里程碑 M0–M5 |
| docs/plugin-guide.md | 插件开发指南（**加新路由必读**，含依赖纪律与测试模式） |
| docs/browser-docker.md | 自建 browserless Docker 服务部署（用户已有 Cloudflare Tunnel） |
| README.md | 使用、部署、配置参考、免费额度预算 |

## 3. 线上部署状态 ⚠️

- Worker：`https://tiny-feedhub.lorlike-me.workers.dev`（本机 wrangler 已登录，可直接 deploy/tail/secret）
- KV：`CACHE` 绑定（id 见 wrangler.jsonc）
- Secrets 状态：

| Secret | 状态 |
|---|---|
| `ACCESS_KEY` | ✅ 已配置（值只有用户知道，不在仓库） |
| `BILIBILI_COOKIE` | ✅ 精选字段（buvid3/buvid4/b_nut/_uuid/buvid_fp/SESSDATA/bili_jct/DedeUserID/DedeUserID__ckMd5/bili_ticket/b_lsid）；**用户在 bilibili 重新登录后需更新** |
| `RENDERER_ACCOUNT_ID` | ✅ 已配置 |
| `RENDERER_API_TOKEN` | ⚠️ **临时 wrangler OAuth token，约 1 小时过期；过期后 bilibili 路由 502**（Hacker News 不受影响）。用户侧永久方案二选一：① 控制台创建 API Token（Account → Browser Rendering → Edit）后 `pnpm wrangler secret put RENDERER_API_TOKEN`；② 部署自建 browserless（docs/browser-docker.md）并配 `RENDERER_ENDPOINT`/`RENDERER_TOKEN` |

- 验证：`/admin/<ACCESS_KEY>` 看面板；`/api/routes?key=` 403/200；feed 请求需真实 key（本会话无法代替用户鉴权验证）。

## 4. 已装配路由（src/routes/index.ts）

| 路径 | 插件包 | 配置 |
|---|---|---|
| `/hackernews/best` | plugin-hackernews | 无凭证 |
| `/bilibili/user/video/:uid` | plugin-bilibili | `ttl: 3600`、`needSecrets: [BILIBILI_COOKIE]`；用户订阅 UID：206214（灵茶山艾府）、3546765536004490（阳子YoungZi） |

bilibili 数据链路（渲染路径）：真 Chrome（Cookie 注入，注册域 domain）渲染 `nav`（wbi key，KV 缓存 12h）→ wbi 签名渲染 `arc/search` → JSON 从 `<pre>` 解出 → vlist → RSS。
管理页：访问 `/admin`，输入 ACCESS_KEY（存 localStorage，403 时自动清除重输）；数据来自 `/api/routes?key=`。（曾短暂改为 `/admin/<ACCESS_KEY>` 路径携带 key，已按用户要求撤销。）

## 5. 关键决策与踩坑记录（勿重蹈）

1. **bilibili WAF 对 CF 出口 IP 硬封锁**：web API / bj 域名 / APP 接口全部 412，与 Cookie 无关 → 必须走浏览器渲染（CF Browser Rendering REST，免费计划可用）。
2. **`recArchivesByKeywords` 已废弃**（穿透风控后恒 -400）；可用端点是 `/x/space/wbi/arc/search` + 最小参数（`mid/ps/tid/pn/keyword/order=pubdate/platform=web/web_location=1550101/order_avoided=true`）；`dm_img_*` 参数不需要。
3. **Cookie 注入 domain 必须是注册域** `.bilibili.com`（host-only 会 -352 风控失败）——`src/browser/shared.ts` 的 `toBrowserCookies`。
4. **app.ts 曾丢 renderPage 的 opts**（cookies 没传到浏览器）——有回归测试 `test/app.test.ts` 的 'renderer wiring'。
5. wbi 混淆表已与线上 `bili-header.umd.js` 提取的表逐位核对；`md5.ts` 有对 node:crypto 的差分测试。
6. **pnpm 11**：`allowBuilds` 等设置写在 `pnpm-workspace.yaml`（package.json 的 pnpm 字段已废弃）；**`pnpm deploy` 是 pnpm 内置命令**，部署要用 `pnpm wrangler deploy`。
7. vitest mock：Response body 只能读一次，重试类测试用 `mockImplementation` 每次返回新 Response。
8. 免费额度（实测）：Browser Rendering = 600s 浏览器时间/天 + 1 次/10s 限流；nav ≈3.5s、arc ≈6.6s；TTL 3600 时 2 源 ≈317s/天（53%）。非 B 站源零消耗。

## 6. 常用命令

```bash
pnpm test                # 81 用例（另有真实联调：RUN_REAL_TESTS=1 BILIBILI_COOKIE='...' pnpm vitest run packages/plugin-bilibili/test/real.test.ts）
pnpm typecheck           # 根 + packages 全量
pnpm wrangler deploy     # 部署（不要用 pnpm deploy）
pnpm wrangler tail       # 线上日志（结构化 JSON，gate 告警可见风控拦截）
pnpm check:size          # 产物体积（当前 ~188KiB gzip / 上限 1MiB）
```

## 7. 下一步（按优先级）

1. **【用户动作】** 替换 `RENDERER_API_TOKEN`（见 §3 ⚠️），或部署自建 browserless（docs/browser-docker.md，用户已有 Tunnel，只需加一条 Public Hostname）。
2. **M2 知乎路由**：先向用户要知乎订阅源列表；按 plugin-guide 建 `packages/plugin-zhihu`；先无凭证实测风控（预期会遇 -352，渲染路径可复用）；zse-96 签名必要时再实现。
3. **M4 Vercel 双端验证**：`api/[[...route]].ts` 已就位未实测；注意 Vercel Edge 无 KV（L2 为 null）。
4. **管理页增强（可选）**：`CachePayload` 增加 itemCount → 展示每路由缓存新鲜度（fetchedAt/expiresAt）；「强制刷新」按钮（清指定路由 KV）。
5. **公众号源**：无 serverless 直连方案（REQUIREMENTS R1），需用户决策 wewe-rss 类辅助或独立小服务。

## 8. 仓库习惯

- main 分支，中文 commit message，按 feat/refactor/chore/docs 分类。
- **任何真实凭证不入库**（曾全库扫描确认）；Secret 只经 `wrangler secret put`。
- 工作区保持干净再收尾；上一会话曾出现他人未提交的废弃改动，丢弃前先与用户确认。
