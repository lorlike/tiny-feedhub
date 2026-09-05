import type { CacheLike, KVLike } from './types'

export interface CachePayload {
  xml: string
  etag: string
  lastModified: string
  fetchedAt: number
  expiresAt: number
}

/** KV 硬 TTL：仅作回收上限，新鲜度由 expiresAt 判定（stale-if-error 的前提） */
export const KV_HARD_TTL_SECONDS = 7 * 24 * 3600

const L1_FAKE_ORIGIN = 'https://cache.tiny-feedhub.internal'

/** TTL ±10% 抖动，避免集中过期 */
export function withTtlJitter(ttlSeconds: number): number {
  const jitter = ttlSeconds * 0.1
  return Math.max(1, Math.round(ttlSeconds + (Math.random() * 2 - 1) * jitter))
}

export function isFresh(payload: CachePayload, now = Date.now()): boolean {
  return payload.expiresAt > now
}

/**
 * 两层缓存：L1（Cache API / 内存）→ L2（KV）。
 * KV 只在 put（即真实回源后）写入；L2 命中回填 L1，不写 KV。
 */
export class FeedCache {
  readonly #l1: CacheLike | null
  readonly #l2: KVLike | null
  readonly #waitUntil: (promise: Promise<unknown>) => void

  constructor(options: {
    l1?: CacheLike | null
    l2?: KVLike | null
    waitUntil: (promise: Promise<unknown>) => void
  }) {
    this.#l1 = options.l1 ?? null
    this.#l2 = options.l2 ?? null
    this.#waitUntil = options.waitUntil
  }

  /** 返回 payload（无论新鲜与否）；调用方用 isFresh 判定，过期值用作 stale-if-error 兜底 */
  async get(key: string): Promise<CachePayload | null> {
    const raw = (await this.#readL1(key)) ?? (await this.#readL2(key))
    if (raw === null) return null
    try {
      return JSON.parse(raw) as CachePayload
    } catch {
      return null
    }
  }

  async put(key: string, payload: CachePayload, ttlSeconds: number): Promise<void> {
    const raw = JSON.stringify(payload)
    if (this.#l1 !== null) {
      const maxAge = Math.min(Math.max(1, ttlSeconds), KV_HARD_TTL_SECONDS)
      const response = new Response(raw, {
        headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${maxAge}` },
      })
      await this.#l1.put(this.#l1Key(key), response)
    }
    if (this.#l2 !== null) {
      this.#waitUntil(this.#l2.put(key, raw, KV_HARD_TTL_SECONDS).catch(() => {}))
    }
  }

  async #readL1(key: string): Promise<string | null> {
    if (this.#l1 === null) return null
    try {
      const response = await this.#l1.get(this.#l1Key(key))
      return response === undefined ? null : await response.text()
    } catch {
      return null
    }
  }

  async #readL2(key: string): Promise<string | null> {
    if (this.#l2 === null) return null
    try {
      const raw = await this.#l2.get(key)
      if (raw === null) return null
      if (this.#l1 !== null) {
        // L2 命中回填 L1：max-age 取剩余新鲜度，过期 payload 只给很短的存活期
        const remaining = this.#remainingFreshSeconds(raw)
        const maxAge = Math.max(1, Math.min(remaining, KV_HARD_TTL_SECONDS))
        this.#waitUntil(
          this.#l1
            .put(
              this.#l1Key(key),
              new Response(raw, {
                headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${maxAge}` },
              }),
            )
            .catch(() => {}),
        )
      }
      return raw
    } catch {
      return null
    }
  }

  #remainingFreshSeconds(raw: string): number {
    try {
      const payload = JSON.parse(raw) as CachePayload
      return Math.floor((payload.expiresAt - Date.now()) / 1000)
    } catch {
      return 1
    }
  }

  #l1Key(key: string): string {
    return `${L1_FAKE_ORIGIN}/${key}`
  }
}
