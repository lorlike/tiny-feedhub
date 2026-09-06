import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { definePlugin, type CacheLike, type KVLike, type RuntimeEnv } from '@tiny-feedhub/core'
import { best } from '@tiny-feedhub/plugin-hackernews'
import { createApp } from '../src/app'
import { createRegistry } from '../src/registry'

const STORY_IDS = [1, 2, 3]

function hnItem(id: number) {
  const base = { id, type: 'story', by: `user${id}`, time: 1725600000 + id * 60, score: 100 - id, descendants: id }
  if (id === 1) return { ...base, title: 'Foo & Bar', url: 'https://example.com/a' }
  if (id === 2) return { ...base, title: 'Second Story & <Tags>' }
  return { ...base, title: 'Third', text: '<i>self text</i>' }
}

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
  const like: KVLike = {
    async get(key) {
      return store.get(key) ?? null
    },
    async put(key, value) {
      store.set(key, value)
    },
  }
  return { like, store }
}

function makeApp(options: { accessKey?: string } = {}) {
  const l1 = fakeL1()
  const kv = fakeKV()
  const background: Array<Promise<unknown>> = []
  const env: RuntimeEnv = {
    secrets: options.accessKey === undefined ? {} : { ACCESS_KEY: options.accessKey },
    cache: l1.like,
    kv: kv.like,
    waitUntil: (promise) => background.push(promise),
    renderer: null,
  }
  const registry = createRegistry()
  registry.use(best)
  const app = createApp(() => env, registry)
  return { app, l1, kv, flush: () => Promise.allSettled(background) }
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn(async (input: string | URL) => {
    const url = String(input)
    if (url.includes('beststories.json')) return Response.json(STORY_IDS)
    const id = Number(/item\/(\d+)\.json/.exec(url)?.[1])
    return Response.json(hnItem(id))
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GET /hackernews/best', () => {
  it('renders RSS on first request', async () => {
    const { app } = makeApp()
    const res = await app.request('https://feed.test/hackernews/best')

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/rss+xml')
    const xml = await res.text()
    expect(xml).toContain('<rss version="2.0"')
    expect(xml).toContain('<title>Foo &amp; Bar</title>')
    expect(xml).toContain('https://news.ycombinator.com/item?id=2')
    expect(fetchMock).toHaveBeenCalledTimes(1 + STORY_IDS.length)
  })

  it('serves second request from cache without upstream calls', async () => {
    const { app } = makeApp()
    await app.request('https://feed.test/hackernews/best')
    const callsAfterFirst = fetchMock.mock.calls.length

    const res = await app.request('https://feed.test/hackernews/best')
    expect(res.status).toBe(200)
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst)
  })

  it('returns 304 for matching If-None-Match', async () => {
    const { app } = makeApp()
    const first = await app.request('https://feed.test/hackernews/best')
    const etag = first.headers.get('etag')
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/)

    const second = await app.request('https://feed.test/hackernews/best', {
      headers: { 'if-none-match': etag! },
    })
    expect(second.status).toBe(304)
    expect(await second.text()).toBe('')
  })

  it('applies RSSHub-style limit/filter transforms', async () => {
    const { app } = makeApp()
    const res = await app.request('https://feed.test/hackernews/best?limit=1&filter=foo')
    const xml = await res.text()
    expect(xml.match(/<item>/g)).toHaveLength(1)
    expect(xml).toContain('Foo &amp; Bar')
  })

  it('emits Last-Modified', async () => {
    const { app } = makeApp()
    const res = await app.request('https://feed.test/hackernews/best')
    expect(res.headers.get('last-modified')).toBeTruthy()
  })
})

describe('access key', () => {
  const BASE = 'https://feed.test/hackernews/best'

  it('403 when key configured but missing', async () => {
    const { app } = makeApp({ accessKey: 'k' })
    const res = await app.request(BASE)
    expect(res.status).toBe(403)
  })

  it('200 with correct key prefix', async () => {
    const { app } = makeApp({ accessKey: 'k' })
    const res = await app.request(`https://feed.test/k/hackernews/best`)
    expect(res.status).toBe(200)
  })

  it('403 with wrong key prefix', async () => {
    const { app } = makeApp({ accessKey: 'k' })
    const res = await app.request(`https://feed.test/wrong/hackernews/best`)
    expect(res.status).toBe(403)
  })

  it('200 with valid ?key= form', async () => {
    const { app } = makeApp({ accessKey: 'k' })
    const res = await app.request(`${BASE}?key=k`)
    expect(res.status).toBe(200)
  })

  it('403 with invalid ?key= form', async () => {
    const { app } = makeApp({ accessKey: 'k' })
    const res = await app.request(`${BASE}?key=bad`)
    expect(res.status).toBe(403)
  })

  it('404 for unknown route even with valid key', async () => {
    const { app } = makeApp({ accessKey: 'k' })
    const res = await app.request('https://feed.test/k/nope')
    expect(res.status).toBe(404)
  })

  it('serves public when key is not configured', async () => {
    const { app } = makeApp()
    const res = await app.request(BASE)
    expect(res.status).toBe(200)
  })

  it('uses the same cache entry across auth forms', async () => {
    const { app } = makeApp({ accessKey: 'k' })
    await app.request(`https://feed.test/k/hackernews/best`)
    const calls = fetchMock.mock.calls.length
    const res = await app.request(`${BASE}?key=k`)
    expect(res.status).toBe(200)
    expect(fetchMock.mock.calls.length).toBe(calls)
  })
})

describe('cache fallback', () => {
  it('serves stale value with marker when upstream fails', async () => {
    const { app, l1, kv, flush } = makeApp()
    await app.request('https://feed.test/hackernews/best')
    await flush()

    for (const [key, raw] of kv.store) {
      const payload = JSON.parse(raw) as { expiresAt: number }
      payload.expiresAt = Date.now() - 1000
      kv.store.set(key, JSON.stringify(payload))
    }
    l1.store.clear()

    fetchMock.mockRejectedValue(new Error('upstream down'))
    const res = await app.request('https://feed.test/hackernews/best')

    expect(res.status).toBe(200)
    expect(res.headers.get('x-tiny-feedhub-stale')).toBe('1')
    expect(await res.text()).toContain('<rss version="2.0"')
  })

  it('502 when upstream fails with no cached value', async () => {
    const { app } = makeApp()
    fetchMock.mockRejectedValue(new Error('upstream down'))
    const res = await app.request('https://feed.test/hackernews/best')
    expect(res.status).toBe(502)
  })
})

describe('renderer wiring', () => {
  it('passes render opts (cookies) through to the platform renderer', async () => {
    const render = vi.fn(async () => 'irrelevant')
    const env: RuntimeEnv = {
      secrets: {},
      cache: null,
      kv: null,
      waitUntil: () => {},
      renderer: { kind: 'test-renderer', render },
    }
    const registry = createRegistry()
    registry.use(
      definePlugin({
        name: 'test/render',
        path: '/test/render',
        load: async (ctx) => {
          await ctx.renderPage!('https://example.com/page', { cookies: 'a=b' })
          return { title: 't', link: 'l', items: [] }
        },
      }),
    )
    const app = createApp(() => env, registry)

    const res = await app.request('https://feed.test/test/render')
    expect(res.status).toBe(200)
    // 回归防护：renderPage 必须把 opts（cookies）透传给平台渲染器
    expect(render).toHaveBeenCalledWith('https://example.com/page', { cookies: 'a=b' })
  })
})

describe('admin & routes api', () => {
  function makeAdminApp(options: { accessKey?: string; secrets?: Record<string, string>; rendererKind?: string } = {}) {
    const env: RuntimeEnv = {
      secrets: { ...(options.accessKey === undefined ? {} : { ACCESS_KEY: options.accessKey }), ...options.secrets },
      cache: null,
      kv: null,
      waitUntil: () => {},
      renderer: options.rendererKind === undefined ? null : { kind: options.rendererKind, render: async () => '<html/>' },
    }
    const registry = createRegistry()
    registry.use(best)
    registry.use(
      definePlugin({
        name: 'test/secured',
        path: '/test/secured',
        needSecrets: ['FOO_TOKEN'],
        load: async () => ({ title: 't', link: 'l', items: [] }),
      }),
    )
    return { app: createApp(() => env, registry) }
  }

  it('serves the admin panel at /admin/<key>', async () => {
    const { app } = makeAdminApp({ accessKey: 'k' })
    const res = await app.request('https://feed.test/admin/k')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/html')
    expect(await res.text()).toContain('tiny-feedhub 路由管理')
  })

  it('rejects /admin without or with wrong key when configured', async () => {
    const { app } = makeAdminApp({ accessKey: 'k' })
    expect((await app.request('https://feed.test/admin')).status).toBe(403)
    expect((await app.request('https://feed.test/admin/wrong')).status).toBe(403)
  })

  it('serves the admin page hint in public mode without key', async () => {
    const { app } = makeAdminApp()
    const res = await app.request('https://feed.test/admin')
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('/admin/&lt;ACCESS_KEY&gt;')
  })

  it('GET /api/routes requires the access key when configured', async () => {
    const { app } = makeAdminApp({ accessKey: 'k' })
    expect((await app.request('https://feed.test/api/routes')).status).toBe(403)
    expect((await app.request('https://feed.test/api/routes?key=wrong')).status).toBe(403)
    const res = await app.request('https://feed.test/api/routes?key=k')
    expect(res.status).toBe(200)
  })

  it('exposes resolved route config and system info', async () => {
    const { app } = makeAdminApp({ accessKey: 'k', secrets: {}, rendererKind: 'cf-browser-rest' })
    const res = await app.request('https://feed.test/api/routes?key=k')
    const data = (await res.json()) as {
      routes: Array<{ name: string; path: string; ttl: number; needSecrets: string[]; missingSecrets: string[]; needRender: boolean; vars?: unknown }>
      system: { renderer: string | null; kv: boolean }
    }

    const secured = data.routes.find((route) => route.name === 'test/secured')!
    expect(secured.path).toBe('/test/secured')
    expect(secured.needSecrets).toEqual(['FOO_TOKEN'])
    expect(secured.missingSecrets).toEqual(['FOO_TOKEN'])
    expect(data.routes.find((route) => route.name === 'hackernews/best')).toMatchObject({
      ttl: 1800,
      needSecrets: [],
      missingSecrets: [],
    })
    expect(data.system).toEqual({ renderer: 'cf-browser-rest', kv: false })
  })

  it('public mode serves /api/routes without key', async () => {
    const { app } = makeAdminApp()
    const res = await app.request('https://feed.test/api/routes')
    expect(res.status).toBe(200)
  })
})
