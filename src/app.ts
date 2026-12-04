import { Hono, type Context } from 'hono'
import { etag } from 'hono/etag'
import {
  DEFAULT_FEED_TTL_SECONDS,
  FeedhubError,
  createLogger,
  parseLogLevel,
  md5,
  type RuntimeEnv,
} from '@tiny-feedhub/core'
import type { Registry } from './registry'
import { ADMIN_PATH, BILI_USER_API_PATH, HEALTH_PATH, LEGACY_ADMIN_PATH, PROXY_PROBE_PATH, ROUTES_API_PATH } from './constants'
import { cacheMiddleware } from './http/cache'
import { prepareMiddleware } from './http/prepare'
import { resolveMiddleware } from './http/resolve'
import { feedHandler } from './feed/handler'
import { probeProxy } from './proxy/probe'
import { lookupBiliUser } from './lookup/bili-user'
import { CACHE_KEY_PREFIX } from './feed/cache'
import { adminHtml } from './admin'
import type { CloudflareBindings } from './platform/cloudflare'
import type { AppEnv } from './types'

export type EnvFactory = (c: Context) => RuntimeEnv

/** 插件名 → 缓存 key 片段：'bilibili/user-video' → 'bilibili-user-video' */
function slug(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
}

/**
 * 组装 Hono app。
 *
 * feed 请求的链路（按注册顺序）：
 *   injectEnv → resolve → prepare → cache → feedHandler
 *     平台能力    鉴权+分发   前置校验   缓存编排   回源+序列化
 *
 * 每个环节只做一件事，通过 `c.set()` 把结果交给下一环。
 */
export function createApp(getEnv: EnvFactory, registry: Registry): Hono<AppEnv> {
  const app = new Hono<AppEnv>()

  app.onError((error, c) => {
    const logLevel = parseLogLevel(getEnv(c).secrets.LOG_LEVEL)
    if (error instanceof FeedhubError) {
      createLogger({ code: error.code }, logLevel).error({
        status: error.status,
        message: error.message,
        ...(error.extra ?? {}),
      })
      return new Response(error.message, { status: error.status })
    }
    createLogger({ code: 'internal_error' }, parseLogLevel(getEnv(c).secrets.LOG_LEVEL)).error({
      status: 500,
      message: error instanceof Error ? (error.stack ?? error.message) : String(error),
    })
    return new Response('internal error', { status: 500 })
  })

  // 健康检查：供探活使用，不鉴权、不碰缓存与上游
  app.get(HEALTH_PATH, (c) => c.json({ status: 'ok' }))

  // 浏览器默认请求 /favicon.ico；302 到静态资产 /favicon.svg（由 Cloudflare 边缘直接服务）
  app.get('/favicon.ico', (c) => c.redirect('/favicon.svg', 302))

  // --- 管理端点：静态路径，注册在 feed 链路之前（中间件不拦截） ---
  //
  // 鉴权不在这里做：根路由与 /api/* 由 Cloudflare Access 保护（边缘拦截，
  // 未登录直接 302 到 IdP），见 README「管理面板」。
  // Access 侧对 feed 路由（/<ACCESS_KEY>/*）与 /health 配了 public 覆盖，
  // 故阅读器不受影响。
  app.get(ADMIN_PATH, (c) => c.html(adminHtml()))

  // 旧书签兼容
  app.get(LEGACY_ADMIN_PATH, (c) => c.redirect(ADMIN_PATH, 302))

  // 管理端点本身不做鉴权（由 Cloudflare Access 在边缘完成）：只暴露路由元信息
  // （名称/路径/TTL/缺失的 Secret 名），不含任何凭证值。
  app.get(ROUTES_API_PATH, (c) => {
    const env = getEnv(c)
    const proxyConfigured = env.upstream !== null
    // 订阅链接 = /<ACCESS_KEY><route path>；未配置 key（公开模式）则不带前缀
    const key = env.secrets.ACCESS_KEY
    const keyPrefix = key === undefined || key === '' ? '' : `/${key}`
    const routes = registry.list().map((mount) => ({
      name: mount.plugin.name,
      path: mount.plugin.path,
      subscribePath: `${keyPrefix}${mount.plugin.path}`,
      ttl: mount.cfg.ttl ?? mount.plugin.ttl ?? DEFAULT_FEED_TTL_SECONDS,
      needSecrets: mount.plugin.needSecrets ?? [],
      missingSecrets: (mount.plugin.needSecrets ?? []).filter((name) => !env.secrets[name]),
      needFixedIp: mount.plugin.needFixedIp === true,
      // 声明了 needFixedIp 但没配代理时会静默降级，这里如实反映实际出口
      usingFixedIp: mount.plugin.needFixedIp === true && proxyConfigured,
      vars: mount.cfg.vars,
    }))
    return c.json({ routes, system: { proxy: proxyConfigured } })
  })

  // 代理连通性探活：经代理真实出网一次，返回出口 IP。
  // 只探 HTTP 通路；目标站点是否接受该 IP 需按路由单独验证。
  app.get(PROXY_PROBE_PATH, async (c) => {
    const env = getEnv(c)
    return c.json(await probeProxy(env.upstream))
  })

  // 按 uid 查 bilibili 用户名：管理页用来确认参数没填错。
  // 不缓存、不重试——由人点按钮触发，重试只会更容易触发风控。
  app.get(BILI_USER_API_PATH, async (c) => {
    const uid = (c.req.query('uid') ?? '').trim()
    if (!/^\d{1,19}$/.test(uid)) return c.json({ ok: false, error: 'uid 必须是纯数字' }, 400)
    return c.json(await lookupBiliUser(uid, getEnv(c)))
  })

  // --- feed 链路：每个中间件只做一件事 ---

  // 1. 条件请求：If-None-Match 命中 → 304。复用下游设置的 etag header，不做额外哈希。
  //    放在链路最前，命中时后续环节（鉴权/缓存/回源）全部跳过。
  app.use('/*', etag())

  // 2. 注入平台能力（后续环节只读）
  app.use('/*', async (c, next) => {
    c.set('env', getEnv(c))
    await next()
  })

  // 3. 鉴权 + 路由解析 → c.set('route') / c.set('log')
  app.use('/*', resolveMiddleware(registry))

  // 4. 前置校验 + 缓存 key/TTL → c.set('cacheKey') / c.set('ttl')
  app.use('/*', prepareMiddleware(slug, md5, CACHE_KEY_PREFIX))

  // 5. 缓存编排：命中直接返回，未命中原样放行并落盘
  app.use('/*', cacheMiddleware())

  // 6. 回源 + 序列化 → c.set('payload')
  app.on(['GET', 'HEAD'], '/*', feedHandler)

  return app
}
