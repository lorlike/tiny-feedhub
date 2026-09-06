import { Hono, type Context } from 'hono'
import {
  AuthError,
  CredentialError,
  FeedCache,
  FeedhubError,
  RenderUnavailable,
  RouteNotFound,
  applyItemTransforms,
  buildRss,
  createLogger,
  createUpstreamFetch,
  isFresh,
  md5,
  parseFeedQuery,
  parseHtml,
  withTtlJitter,
  type CachePayload,
  type RouteConfig,
  type RouteContext,
  type RoutePlugin,
  type RuntimeEnv,
} from '@tiny-feedhub/core'
import type { Registry } from './registry'
import { servePayload } from './middleware/conditional'
import { adminHtml } from './admin'

const DEFAULT_TTL_SECONDS = 1800
const upstream = createUpstreamFetch()

export type EnvFactory = (c: Context) => RuntimeEnv

interface Resolved {
  plugin: RoutePlugin
  cfg: RouteConfig
  params: Record<string, string>
}

/**
 * 解析顺序：
 * 1. ?key= 已配置时校验，无效直接 403
 * 2. 完整路径命中 → key 未配置（公开模式）或已带有效 ?key= 才放行
 * 3. 首段作为 Token 剥离后再匹配（仅 key 已配置时）
 * 4. 其余 404
 */
function resolveRoute(
  registry: Registry,
  pathname: string,
  accessKey: string | undefined,
  queryKey: string | null,
): Resolved {
  if (accessKey !== undefined && queryKey !== null && queryKey !== accessKey) {
    throw new AuthError()
  }

  const direct = registry.match(pathname)
  if (direct !== null) {
    if (accessKey !== undefined && queryKey === null) throw new AuthError()
    return { plugin: direct.mount.plugin, cfg: direct.mount.cfg, params: direct.params }
  }

  if (accessKey !== undefined) {
    const segments = pathname.split('/').filter(Boolean)
    if (segments.length > 1) {
      let token = segments[0]
      try {
        token = decodeURIComponent(token)
      } catch {
        /* 保持原样参与比较 */
      }
      const match = registry.match(`/${segments.slice(1).join('/')}`)
      if (match !== null) {
        if (token !== accessKey) throw new AuthError()
        return { plugin: match.mount.plugin, cfg: match.mount.cfg, params: match.params }
      }
    }
  }

  throw new RouteNotFound(pathname)
}

function slug(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
}

export function createApp(getEnv: EnvFactory, registry: Registry): Hono {
  const app = new Hono()

  app.onError((error, c) => {
    if (error instanceof FeedhubError) {
      createLogger({ code: error.code }).error({
        status: error.status,
        message: error.message,
        ...(error.extra ?? {}),
      })
      return new Response(error.message, { status: error.status })
    }
    createLogger({ code: 'internal_error' }).error({
      status: 500,
      message: error instanceof Error ? (error.stack ?? error.message) : String(error),
    })
    return new Response('internal error', { status: 500 })
  })

  // 管理端点：注册在插件 catch-all 之前，静态路径优先命中
  // 面板地址 /admin/<ACCESS_KEY>：key 从路径读取，可收藏书签免输
  app.get('/admin/:key?', (c) => {
    const env = getEnv(c)
    const key = c.req.param('key')
    if (env.secrets.ACCESS_KEY !== undefined && key !== env.secrets.ACCESS_KEY) {
      throw new AuthError()
    }
    return c.html(adminHtml())
  })

  app.get('/api/routes', (c) => {
    const env = getEnv(c)
    const queryKey = new URL(c.req.url).searchParams.get('key')
    if (env.secrets.ACCESS_KEY !== undefined && queryKey !== env.secrets.ACCESS_KEY) {
      throw new AuthError()
    }
    const routes = registry.list().map((mount) => ({
      name: mount.plugin.name,
      path: mount.plugin.path,
      ttl: mount.cfg.ttl ?? mount.plugin.ttl ?? DEFAULT_TTL_SECONDS,
      needSecrets: mount.plugin.needSecrets ?? [],
      missingSecrets: (mount.plugin.needSecrets ?? []).filter((name) => !env.secrets[name]),
      needRender: mount.plugin.needRender === true,
      vars: mount.cfg.vars,
    }))
    return c.json({
      routes,
      system: { renderer: env.renderer?.kind ?? null, kv: env.kv !== null },
    })
  })

  app.on(['GET', 'HEAD'], '/*', async (c) => {
    const env = getEnv(c)
    const url = new URL(c.req.url)
    let pathname = url.pathname
    if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1)

    const resolved = resolveRoute(registry, pathname, env.secrets.ACCESS_KEY, url.searchParams.get('key'))
    const { plugin, cfg, params } = resolved
    const log = createLogger({ route: plugin.name })

    for (const secretName of plugin.needSecrets ?? []) {
      if (!env.secrets[secretName]) throw new CredentialError(`missing secret: ${secretName}`, 'missing')
    }
    if (plugin.needRender === true && env.renderer === null) throw new RenderUnavailable()

    const query = parseFeedQuery(url.searchParams)
    const canonical = JSON.stringify({ n: plugin.name, p: params, v: cfg.vars ?? {}, q: query })
    const cacheKey = `feed:v1:${slug(plugin.name)}:${md5(canonical)}`
    const ttl = cfg.ttl ?? plugin.ttl ?? DEFAULT_TTL_SECONDS

    const cache = new FeedCache({ l1: env.cache, l2: env.kv, waitUntil: env.waitUntil })
    const cached = await cache.get(cacheKey)
    if (cached !== null && isFresh(cached)) {
      log.info({ cache: 'hit', status: 200 })
      return servePayload(c, cached, false)
    }

    const renderer = env.renderer
    const ctx: RouteContext = {
      params,
      query: url.searchParams,
      cfg,
      env,
      fetch: upstream,
      parseHtml,
      renderPage:
        renderer === null ? undefined : (target, opts) => renderer.render(target, opts),
      log,
    }

    try {
      const feed = await plugin.load(ctx)
      const xml = buildRss({ ...feed, items: applyItemTransforms(feed.items, query) })
      const fetchedAt = Date.now()
      const payload: CachePayload = {
        xml,
        etag: `"${md5(xml)}"`,
        lastModified: new Date(fetchedAt).toUTCString(),
        fetchedAt,
        expiresAt: fetchedAt + withTtlJitter(ttl) * 1000,
      }
      await cache.put(cacheKey, payload, ttl)
      log.info({ cache: 'miss', status: 200, ttl })
      return servePayload(c, payload, false)
    } catch (error) {
      if (cached !== null) {
        log.warn({
          cache: 'stale',
          status: 200,
          reason: error instanceof Error ? error.message : String(error),
        })
        return servePayload(c, cached, true)
      }
      log.error({
        status: error instanceof FeedhubError ? error.status : 500,
        reason: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  })

  return app
}
