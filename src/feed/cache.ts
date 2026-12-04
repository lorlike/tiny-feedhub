import type { CacheLike } from '@tiny-feedhub/core'

/** 缓存条目：XML 已序列化，ETag/Last-Modified 供条件请求，expiresAt 供新鲜度判定 */
export interface CachePayload {
  xml: string
  etag: string
  lastModified: string
  fetchedAt: number
  expiresAt: number
}

/** 缓存 key 命名空间：结构变更时改版本号，等于全量失效 */
export const CACHE_KEY_PREFIX = 'feed:v1'

/** TTL 抖动比例：±10%，避免缓存集中过期造成回源尖峰 */
const TTL_JITTER_RATIO = 0.1

/** Cache API 需要一个绝对 URL 作 key，这里用一个不会被真实访问的假 origin */
export const L1_FAKE_ORIGIN = 'https://cache.tiny-feedhub.internal'

export function withTtlJitter(ttlSeconds: number): number {
  const jitter = ttlSeconds * TTL_JITTER_RATIO
  return Math.max(1, Math.round(ttlSeconds + (Math.random() * 2 - 1) * jitter))
}

export function isFresh(payload: CachePayload, now = Date.now()): boolean {
  return payload.expiresAt > now
}

/**
 * 单层缓存：Cloudflare Cache API（`caches.default`）。
 *
 * 为什么只有一层：KV 写入配额（1000/天）是紧约束，而 Cache API 免费且无配额压力。
 * 代价是缓存**只在单个数据中心有效**，跨机房时各自回源——对 RSS 场景可接受。
 *
 * 关键：L1 的 `max-age` 直接由 `payload.expiresAt` 推导，两者共用一个时钟。
 * 若各算各的，约一半情况下 L1 会持有已过期的数据，白白触发一次回源。
 */
export class FeedCache {
  readonly #l1: CacheLike | null

  constructor(options: { l1?: CacheLike | null }) {
    this.#l1 = options.l1 ?? null
  }

  /** 返回 payload（无论新鲜与否）；调用方用 isFresh 判定新鲜度 */
  async get(key: string): Promise<CachePayload | null> {
    if (this.#l1 === null) return null
    try {
      const response = await this.#l1.get(this.#l1Key(key))
      if (response === undefined) return null
      return JSON.parse(await response.text()) as CachePayload
    } catch {
      return null
    }
  }

  async put(key: string, payload: CachePayload): Promise<void> {
    if (this.#l1 === null) return
    try {
      // max-age 与 payload.expiresAt 同源，避免两个时钟打架
      const maxAge = Math.max(1, Math.floor((payload.expiresAt - Date.now()) / 1000))
      await this.#l1.put(
        this.#l1Key(key),
        new Response(JSON.stringify(payload), {
          headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${maxAge}` },
        }),
      )
    } catch {
      // 缓存写失败不影响主流程
    }
  }

  #l1Key(key: string): string {
    return `${L1_FAKE_ORIGIN}/${key}`
  }
}
