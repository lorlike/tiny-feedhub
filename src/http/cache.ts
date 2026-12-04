import type { Context, Next } from 'hono'
import { FeedhubError } from '@tiny-feedhub/core'
import { FeedCache, isFresh } from '../feed/cache'
import { servePayload } from './serve-payload'
import type { AppEnv } from '../types'

/**
 * 中间件：缓存。
 *
 * 两种出口：
 * 1. 新鲜命中 → 直接返回缓存（不调下游）
 * 2. 未命中 → 放行下游；成功则落盘，失败则原样抛给 onError（由阅读器自行处理错误）
 *
 * handler 通过 `c.set('payloadError')` 上报失败而不是直接 throw：
 * Hono 的 onError 一旦触发就锁定响应，中间件失去干预机会；这里需要在抛出前
 * 补一条结构化日志（含路由名与失败原因）。
 */
export function cacheMiddleware() {
  return async (c: Context<AppEnv>, next: Next) => {
    const log = c.get('log')
    const key = c.get('cacheKey')

    const cache = new FeedCache({ l1: c.get('env').cache })
    const cached = await cache.get(key)

    if (cached !== null && isFresh(cached)) {
      log.info({ message: 'cache hit', cache: 'hit', status: 200 })
      c.res = servePayload(c, cached)
      return
    }

    await next()

    const failure = c.get('payloadError')
    if (failure !== undefined) {
      log.error({
        message: failure instanceof Error ? failure.message : String(failure),
        status: failure instanceof FeedhubError ? failure.status : 500,
        ...(failure instanceof Error && failure.stack !== undefined ? { stack: failure.stack } : {}),
      })
      throw failure
    }

    const payload = c.get('payload')
    await cache.put(key, payload)
    log.info({ message: 'cache miss', cache: 'miss', status: 200, ttl: c.get('ttl') })
    c.res = servePayload(c, payload)
  }
}
