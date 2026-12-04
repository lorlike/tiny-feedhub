# HANDOFF — 交接文档

> 给下一个开发会话的完整上下文。最后更新：2026-09-07（main @ ac1b816，工作区干净，81 测试全绿）。
> 新会话建议先读本文件，再按需查阅文档地图中的专项文档。

## 1. 一句话现状

tiny-feedhub（RSSHub 的轻量替代，TypeScript + Hono，pnpm workspace 单仓多包）：
**M0 骨架 + M1 bilibili 路由 + 路由管理页**，部署在 **Cloudflare Workers** 上。
Miniflux 端只需改订阅 URL 即可替换 RSSHub。

## 2. 文档地图

| 文件 | 内容 |
|---|---|
| ARCHITECTURE.md | 架构蓝图：模块/接口/缓存/错误表/里程碑 |
| docs/plugin-guide.md | 插件开发指南（**加新路由必读**，含依赖纪律与测试模式） |
| docker/proxy/README.md | 固定 IP 转发服务（Docker，跑在自己的服务器） |
| README.md | 使用、部署、配置参考、资源占用 |

## 3. 部署状态

- 生产域名：`https://feedhub.lorlike.dpdns.org`（自定义域，✅ 已绑定 + 证书有效；已在 `wrangler.toml` 的 `routes` 声明）
- `https://tiny-feedhub.lorlike-me.workers.dev` 仍指向同一 Worker，但**部分地区 DNS 污染，不可用**，仅作应急/排障入口
- 本机 wrangler 已登录（lorlike.me@gmail.com / Lorlike 账号），可直接 deploy/tail/secret
- 配置分两类（Secret 不入库且不进构建产物，`[vars]` 进版本库）：

| 配置 | 存放位置 | 状态 |
|---|---|---|
| `ACCESS_KEY` | **Secret** | ✅ 已配置（`secret_text`）；仓库里只有占位符 |
| `PROXY_ENDPOINT` | **Secret** | ⚠️ 未配置。机房 IP 被拉黑时才需要（见 docker/proxy/README.md） |
| `BILIBILI_COOKIE` | **Secret** | ✅ 已配置；**关键字段是设备指纹** `buvid3`/`buvid4`/`b_lsid`（缺了返回 -352） |
| `PROXY_TOKEN` | **Secret** | 转发服务的鉴权 TOKEN（可选） |

- 验证：`/health` 返回 `{"status":"ok"}`；`/admin` 看面板；`/api/routes` 直接 200（不鉴权）；feed 请求需真实 key。

## 4. 已装配路由（src/routes/index.ts）

| 路径 | 插件包 | 配置 |
|---|---|---|
| `/hackernews/best` | plugin-hackernews | 无凭证 |
| `/bilibili/user/video/:uid` | plugin-bilibili | `ttl: 3600`、`needSecrets: [BILIBILI_COOKIE]`；已订 UID：206214（灵茶山艾府）、3546765536004490（阳子YoungZi） |

bilibili 数据链路：`nav`（取 wbi key，缓存 12h）→ wbi 签名 `arc/search` → vlist → RSS。全程普通 `fetch`，无浏览器。
管理页：`/admin` 直接打开，无需凭证；数据来自 `/api/routes`（不鉴权）。

## 5. 关键决策与踩坑记录（勿重蹈）

1. **bilibili 风控查的是设备指纹，不是 IP、也不是浏览器**（2026-10 实测确认）：
   - `arc/search` 带完整 Cookie → `code: 0`；不带 Cookie → `-352`
   - 起决定作用的是 `buvid3` / `buvid4` / `b_lsid`；`SESSDATA` 过期不影响公开投稿列表
   - `-352` 时 `getBuvid()` 会调 `spi` 接口申请新的 buvid3/buvid4 再重试
   - **结论：普通 `fetch` + 完整 Cookie 即可，不需要浏览器渲染，也不需要固定 IP 代理**
2. **浏览器渲染与正向代理都不需要**：bilibili 风控查设备指纹，普通 `fetch` 即可取数。浏览器渲染（CF Browser Rendering / 自建 lightpanda）已删除。
   - **固定 IP 转发服务保留**：Workers 出口 IP 可能被按段拉黑，此时需要它。但 Workers 的 `fetch` 不支持 dispatcher，故改为「目标 URL 放 body」的反向代理形态（见 docker/proxy/README.md）。
3. **`recArchivesByKeywords` 已废弃**（恒 -400）；可用端点是 `/x/space/wbi/arc/search` + 最小参数（`mid/ps/tid/pn/keyword/order=pubdate/platform=web/web_location=1550101/order_avoided=true`）；`dm_img_*` 不需要。
4. wbi 混淆表已与线上 `bili-header.umd.js` 提取的表逐位核对；MD5 用 `@noble/hashes`（不自研密码学原语），`md5.test.ts` 保留对 node:crypto 的差分测试。
5. vitest mock：Response body 只能读一次，重试类测试用 `mockImplementation` 每次返回新 Response。
6. **Hono 陷阱**：配置了 `onError` 后，下游抛错不会让 `next()` reject，而是写入 `c.error`。handler 用 `c.set('payloadError')` 上报失败，缓存中间件先记结构化日志再原样抛出（错误透传给阅读器）。

## 6. 常用命令

```bash
pnpm test                # 全量用例（真实联调默认 skip）
pnpm test:real           # 真实联调；BILIBILI_COOKIE 由 test/setup-env.ts 从 .env 自动读取
                         # 等价于 RUN_REAL_TESTS=1 pnpm vitest run packages/plugin-bilibili/test/real.test.ts
pnpm typecheck           # 根 + admin + packages 全量
pnpm dev                 # wrangler dev，监听 :8787（本地模拟 Cache API）
pnpm deploy              # pnpm build:admin + wrangler deploy
LOG_LEVEL=info pnpm dev  # 本地开日志（生产默认 silent，零输出）
pnpm check:size          # 产物体积（当前 ~260KiB gzip / 上限 1MiB）
```

## 7. 下一步（按优先级）

1. **M2 知乎路由**：先向用户要知乎订阅源列表；按 plugin-guide 建 `packages/plugin-zhihu`；先无凭证实测风控，被墙再带 Cookie；zse-96 签名必要时再实现。
2. **管理页增强（可选）**：`CachePayload` 增加 itemCount → 展示每路由缓存新鲜度；「强制刷新」按钮。
3. **公众号源**：无直连方案（搜狗路线验证码风控严重），需用户决策 wewe-rss 类辅助或独立小服务。
4. **React 体积优化（可选）**：管理页产物 227 KiB（gzip 71 KiB），占 Worker 产物 27%；换 `preact/compat` 可降到约 12 KiB。

## 8. 仓库习惯

- main 分支，中文 commit message，按 feat/refactor/chore/docs 分类。
- **任何真实凭证不入库**；本地放 `.env`（已 gitignore），线上用 `wrangler secret put`。
- 工作区保持干净再收尾；丢弃他人未提交的改动前先与用户确认。
