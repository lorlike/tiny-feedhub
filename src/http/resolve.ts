import type { Context, Next } from 'hono'
import { AuthError, RouteNotFound, createLogger, parseLogLevel } from '@tiny-feedhub/core'
import type { Registry } from '../registry'
import type { AppEnv, RouteInfo } from '../types'

/**
 * 把 URL 路径解析成 `{plugin, cfg, params}`，同时完成鉴权。
 *
 * 只支持 `/:key/<route>` 前缀形式；feed 端点不接受 `?key=`。
 * 管理端点 `/api/routes` 仍用 `?key=`（人工访问的管理接口，不是订阅 URL）。
 *
 * 解析顺序：
 * 1. `ACCESS_KEY` 未配置（公开模式）→ 直接按完整路径匹配
 * 2. `ACCESS_KEY` 已配置 → 首段必须是 key，剩下才是路由路径
 * 3. 未带 key 但路径本身是合法路由 → 403（缺 key），否则 404
 */
export function resolveRoute(
  registry: Registry,
  pathname: string,
  accessKey: string | undefined,
): RouteInfo {
  if (accessKey === undefined) {
    const direct = registry.match(pathname)
    if (direct !== null) return { plugin: direct.mount.plugin, cfg: direct.mount.cfg, params: direct.params }
    throw new RouteNotFound(pathname)
  }

  const segments = pathname.split('/').filter(Boolean)
  if (segments.length >= 2) {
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

  // 没带 token，但路径本身就是合法路由 → 告诉调用方缺 key，而不是含糊地 404
  if (registry.match(pathname) !== null) throw new AuthError()
  throw new RouteNotFound(pathname)
}

/** 中间件：解析路由并写入 `c.set('route')` 与 `c.set('log')` */
export function resolveMiddleware(registry: Registry) {
  return async (c: Context<AppEnv>, next: Next) => {
    const url = new URL(c.req.url)
    let pathname = url.pathname
    if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1)

    const route = resolveRoute(registry, pathname, c.get('env').secrets.ACCESS_KEY)
    c.set('route', route)
    c.set('log', createLogger({ route: route.plugin.name }, parseLogLevel(c.get('env').secrets.LOG_LEVEL)))
    await next()
  }
}
