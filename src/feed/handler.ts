import type { Context } from 'hono'
import {
  applyItemTransforms,
  buildRss,
  createUpstreamFetch,
  md5,
  parseFeedQuery,
  parseHtml,
  type RouteContext,
} from '@tiny-feedhub/core'
import { withTtlJitter, type CachePayload } from './cache'
import type { AppEnv } from '../types'

/** 平台默认出口（无代理或未声明 needFixedIp 时用它） */
const direct = createUpstreamFetch()

/**
 * 选择出口：
 * - 插件声明 `needFixedIp` 且配置了代理 → 走代理（固定 IP）
 * - 声明了但没配代理 → 静默降级为默认出口，记一条 warn
 * - 未声明 → 默认出口（即使配了代理也不用）
 */
function pickUpstream(
  env: AppEnv['Variables']['env'],
  plugin: AppEnv['Variables']['route']['plugin'],
  log: AppEnv['Variables']['log'],
) {
  if (plugin.needFixedIp !== true) return direct

  if (env.upstream === null) {
    log.warn({ message: 'PROXY_ENDPOINT 未配置，降级为默认出口', route: plugin.name, fixedIp: 'unavailable' })
    return direct
  }
  return env.upstream
}

/**
 * feed 端点的最后一环：回源 → 转 RSS → 算 ETag。
 *
 * 只产出数据，不决定响应：
 * - 成功 → `c.set('payload')`
 * - 失败 → `c.set('payloadError')`
 *
 * 响应由 cache 中间件统一生成，保证「命中 / 回源」两条路径的响应格式
 * 完全一致（同一份 servePayload 代码）；回源失败则原样抛给阅读器。
 */
export async function feedHandler(c: Context<AppEnv>): Promise<void> {
  const env = c.get('env')
  const log = c.get('log')
  const { plugin, cfg, params } = c.get('route')
  const ttl = c.get('ttl')

  const url = new URL(c.req.url)
  const query = parseFeedQuery(url.searchParams)

  const ctx: RouteContext = {
    params,
    query: url.searchParams,
    cfg,
    env,
    fetch: pickUpstream(env, plugin, log),
    parseHtml,
    log,
  }

  let feed
  try {
    feed = await plugin.load(ctx)
  } catch (error) {
    c.set('payloadError', error)
    return
  }

  const xml = buildRss({ ...feed, items: applyItemTransforms(feed.items, query) })
  const fetchedAt = Date.now()

  const payload: CachePayload = {
    xml,
    etag: `"${md5(xml)}"`,
    lastModified: new Date(fetchedAt).toUTCString(),
    fetchedAt,
    expiresAt: fetchedAt + withTtlJitter(ttl) * 1000,
  }
  c.set('payload', payload)
}
