import { describe, expect, it } from 'vitest'
import type { CacheLike } from '@tiny-feedhub/core'
import { FeedCache, isFresh, withTtlJitter, type CachePayload } from './cache'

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

function makeCache() {
  const l1 = fakeL1()
  return { cache: new FeedCache({ l1: l1.like }), l1 }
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
  it('writes to L1 once', async () => {
    const { cache, l1 } = makeCache()
    await cache.put('k', payloadWith(1800_000))
    expect(l1.store.size).toBe(1)
  })

  it('L1 max-age 与 payload.expiresAt 同源（不各算各的）', async () => {
    const { cache, l1 } = makeCache()
    const payload = payloadWith(1800_000)
    await cache.put('k', payload)

    const stored = [...l1.store.values()][0]!
    const maxAgeMs = stored.expireAt - Date.now()
    // 允许 2 秒误差：两者都由 expiresAt 推导，不应出现 ±10% 的抖动差
    expect(Math.abs(maxAgeMs - 1800_000)).toBeLessThan(2000)
  })

  it('returns cached payload on hit', async () => {
    const { cache } = makeCache()
    await cache.put('k', payloadWith(1800_000))
    const got = await cache.get('k')
    expect(got).not.toBeNull()
    expect(isFresh(got!)).toBe(true)
    expect(got!.xml).toBe('<rss>...</rss>')
  })

  it('returns expired payload as-is (stale fallback source)', async () => {
    const { cache, l1 } = makeCache()
    // 直接塞一条已过期但 L1 仍存活的记录（模拟 Cache API 尚未驱逐）
    l1.store.set('https://cache.tiny-feedhub.internal/k', {
      raw: JSON.stringify(payloadWith(-1000)),
      expireAt: Date.now() + 60_000,
    })
    const got = await cache.get('k')
    expect(got).not.toBeNull()
    expect(isFresh(got!)).toBe(false)
  })

  it('treats corrupt payload as miss', async () => {
    const { cache, l1 } = makeCache()
    l1.store.set('https://cache.tiny-feedhub.internal/k', { raw: 'not-json', expireAt: Date.now() + 60_000 })
    expect(await cache.get('k')).toBeNull()
  })

  it('is a no-op when no cache backend is configured', async () => {
    const cache = new FeedCache({ l1: null })
    await cache.put('k', payloadWith(1800_000))
    expect(await cache.get('k')).toBeNull()
  })
})
