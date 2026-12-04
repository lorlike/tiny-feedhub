import type { Context, Next } from 'hono'
import { CredentialError, DEFAULT_FEED_TTL_SECONDS, parseFeedQuery } from '@tiny-feedhub/core'
import type { AppEnv } from '../types'

/**
 * 中间件：校验插件声明的前置条件，并计算缓存 key 与 TTL。
 *
 * - `needSecrets` 缺失 → 503（不影响其他路由）
 * - 写入 `c.set('cacheKey')` / `c.set('ttl')`，供缓存中间件使用
 */
export function prepareMiddleware(slug: (name: string) => string, md5: (input: string) => string, cacheKeyPrefix: string) {
  return async (c: Context<AppEnv>, next: Next) => {
    const env = c.get('env')
    const { plugin, cfg, params } = c.get('route')

    for (const secretName of plugin.needSecrets ?? []) {
      if (!env.secrets[secretName]) throw new CredentialError(`missing secret: ${secretName}`, 'missing')
    }

    const query = parseFeedQuery(new URL(c.req.url).searchParams)
    const canonical = JSON.stringify({ n: plugin.name, p: params, v: cfg.vars ?? {}, q: query })

    c.set('cacheKey', `${cacheKeyPrefix}:${slug(plugin.name)}:${md5(canonical)}`)
    c.set('ttl', cfg.ttl ?? plugin.ttl ?? DEFAULT_FEED_TTL_SECONDS)
    await next()
  }
}
