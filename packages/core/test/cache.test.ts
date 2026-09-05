import { describe, expect, it } from 'vitest'
import { FeedCache, isFresh, withTtlJitter, type CachePayload } from '../src/cache'
import type { CacheLike, KVLike } from '../src/types'

function payloadWith(expiresInMs: number): CachePayload {
  const now = Date.now()
  return {
    xml: '<rss>...</rss>',
    etag: '"abc"',
    lastModified: new Date(now).toUTCString(),
    fetchedAt: now,
    expiresAt: now + expiresInMs,
  }
}

/** 模拟 Cache API：遵循所存 Response 的 cache-control max-age */
function fakeL1() {
  const store = new Map<string, { raw: string; expireAt: number }>()
  const like: CacheLike = {
    async get(key) {
      const hit = store.get(key)
      if (hit === undefined) return undefined
      if (hit.expireAt <= Date.now()) {
        store.delete(key)
        return undefined
      }
      return new Response(hit.raw, { headers: { 'content-type': 'application/json' } })
    },
    async put(key, res) {
      const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 0)
      store.set(key, { raw: await res.text(), expireAt: Date.now() + maxAge * 1000 })
    },
  }
  return { like, store }
}

function fakeKV() {
  const store = new Map<string, string>()
  const writes: Array<{ key: string; ttl: number }> = []
  const like: KVLike = {
    async get(key) {
      return store.get(key) ?? null
    },
    async put(key, value, ttlSeconds) {
      writes.push({ key, ttl: ttlSeconds })
      store.set(key, value)
    },
  }
  return { like, store, writes }
}

function makeCache() {
  const l1 = fakeL1()
  const l2 = fakeKV()
  const background: Array<Promise<unknown>> = []
  const cache = new FeedCache({
    l1: l1.like,
    l2: l2.like,
    waitUntil: (promise) => background.push(promise),
  })
  return { cache, l1, l2, background, flush: () => Promise.allSettled(background) }
}

describe('withTtlJitter', () => {
  it('stays within ±10% of ttl', () => {
    for (let i = 0; i < 50; i++) {
      const value = withTtlJitter(1800)
      expect(value).toBeGreaterThanOrEqual(1620)
      expect(value).toBeLessThanOrEqual(1980)
    }
  })
})

describe('FeedCache', () => {
  it('writes L1 (awaited) and L2 exactly once with hard TTL', async () => {
    const { cache, l1, l2, flush } = makeCache()
    await cache.put('k', payloadWith(1800_000), 1800)
    expect(l1.store.size).toBe(1)
    await flush()
    expect(l2.store.size).toBe(1)
    expect(l2.writes[0]?.ttl).toBe(7 * 24 * 3600) // 硬 TTL 仅作回收
  })

  it('serves L1 hit without touching KV', async () => {
    const { cache, l1, l2, flush } = makeCache()
    await cache.put('k', payloadWith(1800_000), 1800)
    await flush()
    const got = await cache.get('k')
    expect(got).not.toBeNull()
    expect(isFresh(got!)).toBe(true)
    expect(l1.store.size).toBe(1)
  })

  it('falls through to L2 and repopulates L1 without writing KV again', async () => {
    const { cache, l1, l2, flush } = makeCache()
    await cache.put('k', payloadWith(1800_000), 1800)
    await flush()
    l1.store.clear() // 模拟 L1 驱逐

    const got = await cache.get('k')
    expect(got).not.toBeNull()
    await flush()
    expect(l1.store.size).toBe(1) // 回填
    expect(l2.writes).toHaveLength(1) // 没有第二次 KV 写
  })

  it('returns expired payload as-is (stale fallback source) and skips L1 backfill for it', async () => {
    const { cache, l1, l2 } = makeCache()
    l2.store.set('k', JSON.stringify(payloadWith(-1000)))
    const got = await cache.get('k')
    expect(got).not.toBeNull()
    expect(isFresh(got!)).toBe(false)
    expect(l1.store.size).toBe(0)
  })

  it('treats corrupt payload as miss', async () => {
    const { cache, l2 } = makeCache()
    l2.store.set('k', 'not-json')
    expect(await cache.get('k')).toBeNull()
  })
})
