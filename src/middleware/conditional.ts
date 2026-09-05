import type { Context } from 'hono'
import type { CachePayload } from '@tiny-feedhub/core'

/**
 * 输出缓存中的 RSS：条件请求命中返回 304（Miniflux 轮询成本最低）；
 * stale 标记告知客户端这是回源失败后的旧值。
 */
export function servePayload(c: Context, payload: CachePayload, stale: boolean): Response {
  const maxAge = Math.max(0, Math.floor((payload.expiresAt - Date.now()) / 1000))
  const headers: Record<string, string> = {
    etag: payload.etag,
    'last-modified': payload.lastModified,
    'cache-control': `public, max-age=${maxAge}`,
  }
  if (stale) headers['x-tiny-feedhub-stale'] = '1'

  const ifNoneMatch = c.req.header('if-none-match')
  if (ifNoneMatch !== undefined && etagMatches(ifNoneMatch, payload.etag)) {
    return c.body(null, 304, headers)
  }
  const ifModifiedSince = c.req.header('if-modified-since')
  if (ifNoneMatch === undefined && ifModifiedSince !== undefined) {
    const since = Date.parse(ifModifiedSince)
    if (!Number.isNaN(since) && Math.floor(payload.fetchedAt / 1000) * 1000 <= since) {
      return c.body(null, 304, headers)
    }
  }
  return c.body(payload.xml, 200, { ...headers, 'content-type': 'application/rss+xml; charset=utf-8' })
}

function etagMatches(headerValue: string, etag: string): boolean {
  return headerValue
    .split(',')
    .map((candidate) => candidate.trim().replace(/^W\//, ''))
    .includes(etag)
}
