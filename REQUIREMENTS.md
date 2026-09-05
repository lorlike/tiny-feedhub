# tiny-feedhub 需求说明

> 目标：用一套轻量的 TypeScript 服务替代 RSSHub，部署在 serverless 上，供 Miniflux 订阅。
> 本文是需求基线，路由清单与部分技术细节随实施推进补充。架构设计见 [ARCHITECTURE.md](./ARCHITECTURE.md)。

## 1. 背景

现状：Miniflux（自建，Go）+ RSSHub（Node.js，依赖重、内存占用高、部署维护成本高）。
痛点集中在 RSSHub 一侧：臃肿、大部分路由用不到。

## 2. 范围

**做**：RSS feed 生成服务 —— 路由分发、上游抓取、内容解析、缓存、RSS 输出。

**不做**：
- 阅读器（Miniflux 保留原样，仅改订阅 URL 域名）
- 全量移植 RSSHub 路由生态 / 社区化
- 微博、Twitter 等未列入凭证源的复杂反爬路线

## 3. 已确认的关键决策

| 决策点 | 结论 | 说明 |
|---|---|---|
| 技术栈 | TypeScript + Hono | 一套代码双端部署，生态成熟；包管理器统一用 pnpm |
| 主平台 | Cloudflare Workers | KV / Cache API / Cron Triggers / Browser Rendering 同家搞定 |
| 副平台 | Vercel（Edge） | 同代码可部署，平台特性经适配层降级 |
| 路由格式 | 兼容 RSSHub | 路径与 RSS 2.0 输出与 RSSHub 一致，Miniflux 只改域名即无缝替换 |
| 路由规模 | 精选按需 | 只实现实际订阅的路由，之后按需增长 |
| 路由架构 | 插件式 + 手动装配 | 每个路由（组）为插件，在装配入口显式加载与配置，不做自动发现 |
| JS 渲染 | API 优先 + 按需渲染 | 路由优先找公开 API/静态页；渲染后端可配置、可缺失 |
| 凭证源 | Bilibili、知乎/公众号 | 签名与 Cookie 在本服务内实现 |
| 访问保护 | 路径 Token | 防止配额被盗刷 |

## 4. 功能需求

- **F1 RSSHub 兼容路由层**：路径风格与 RSSHub 一致（如 `/bilibili/user/video/:uid`）；输出标准 RSS 2.0，`Content-Type: application/rss+xml`；支持常用 query 子集：`limit`、`filter`（关键词过滤）。
- **F2 插件式路由系统**：每个路由（或同源路由组）封装为插件，在装配入口（如 `src/routes/index.ts`）中显式 import、注册并传入配置；插件携带元信息（路径模板、缓存 TTL、是否需要渲染、所需 Secrets），装配时校验缺失的凭证并告警；未装配的插件不进入构建产物（tree-shaking），控制包体积与冷启动。
- **F3 抓取层**：统一的 fetch 封装（UA/headers/超时/重试）；HTML 解析用 cheerio（Workers 开 `nodejs_compat`），与 RSSHub 路由代码风格接近，便于移植。
- **F4 缓存**：两层 —— Cache API 为 L1（免费、无配额压力），KV 为 L2/持久层（仅在上游 miss 时写入，避免 KV 写配额耗尽）；每路由可配 TTL + 随机抖动。
- **F5 条件请求**：输出 `ETag` / `Last-Modified`，正确响应 304，Miniflux 轮询时省配额。
- **F6 凭证与签名**：
  - Bilibili：wbi 签名本地实现（MD5），wbi key 从 nav 接口获取并按天缓存于 KV；Cookie 放 Secrets。
  - 知乎：优先无凭证接口；被墙则带 Cookie（Secrets），必要时实现 zse-96 签名。
  - Cookie 过期时通过日志暴露明确报错，手动更换。
- **F7 渲染后端接口**：路由可声明"需要渲染"；渲染走可配置 endpoint（CF Browser Rendering / Browserless / 自建 headless），未配置时该路由返回明确错误。
- **F8 访问保护**：`ACCESS_KEY` Secret；支持 `/:key/<route>` 前缀与 `?key=` 两种形式；未配置时公开。
- **F9 双端部署**：Cloudflare（wrangler + KV binding + 可选 Browser Rendering binding）与 Vercel（`vercel.json`，Edge runtime）各出一套配置，共享业务代码。
- **F10 可观测**：结构化日志（路由名、上游耗时、缓存命中、错误码）；凭证失效类错误单独标记。

## 5. 非功能需求

- 免费额度内运行：个人订阅规模（约 20 个源、Miniflux 每 15 分钟轮询）≈ 2k 请求/天，远低于 Workers 100k/天；KV 写入是紧约束（1k/天），故缓存策略按 F4 设计。
- 冷启动快：懒加载 + 精简依赖，目标 < 50ms。
- CPU 限制意识：Workers 免费版 10ms CPU/请求，大页面解析与签名实现需轻量。

## 6. 路由清单（待定）

首批路由以实际订阅列表为准（待用户提供）。已确认候选：

- Bilibili：UP 主投稿视频、专栏（wbi 签名）
- 知乎：热榜 / 用户动态 / 收藏夹（可行性需实测）
- 微信公众号：⚠️ 无官方接口，搜狗路线验证码风控严重，见风险 R1

## 7. 风险与对策

- **R1 公众号**：serverless 上无可靠直连方案。对策：优先评估 wewe-rss 类（微信读书凭证）或第三方 feed 服务；实在不行单独保留一个小常驻服务，或放弃该类源。
- **R2 知乎风控**：zse-96 签名与 Cookie 有效期不稳定，实施前先用真实账号实测。
- **R3 KV 写配额**：严格遵循"仅 miss 写入"策略，并为 TTL 加抖动避免集中过期。
- **R4 渲染超时**：Workers 有执行时长上限，渲染类路由需设置较短超时并依赖缓存。

## 8. 里程碑建议

- **M0** 骨架：Hono + Token 中间件 + 两层缓存 + RSS 输出 + 1 个最简路由，完成 Workers 首次部署，Miniflux 端到端跑通
- **M1** Bilibili 路由（wbi 签名 + Cookie）
- **M2** 知乎路由（实测风控后定方案）
- **M3** 渲染后端接入（如有绕不开渲染的源）
- **M4** Vercel 适配层验证，双端 CI 部署

## 9. 待确认

1. 完整订阅源列表（feed 标题或 Miniflux 中的 URL），决定首批路由与优先级
2. 公众号具体是哪些账号、能否接受 wewe-rss 类辅助方案
