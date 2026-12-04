import type { CachePayload } from '../feed/cache'
import type { AppEnv } from '../types'
import type { Context } from 'hono'

/**
 * 组装 RSS 响应（200）。
 *
 * 条件请求（If-None-Match → 304）由 app.ts 注册的 Hono `etag()` 中间件统一处理：
 * 它会复用这里的 `etag` header，命中时自动改写为 304 并按白名单保留响应头。
 */
export function servePayload(c: Context<AppEnv>, payload: CachePayload): Response {
  const maxAge = Math.max(0, Math.floor((payload.expiresAt - Date.now()) / 1000))
  return c.body(payload.xml, 200, {
    etag: payload.etag,
    'last-modified': payload.lastModified,
    'cache-control': `public, max-age=${maxAge}`,
    'content-type': 'application/rss+xml; charset=utf-8',
  })
}
