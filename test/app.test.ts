import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type CacheLike, type RoutePlugin, type RuntimeEnv } from '@tiny-feedhub/core'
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

function makeApp(
  options: {
    accessKey?: string
    upstream?: RuntimeEnv['upstream']
    needFixedIp?: boolean
    logLevel?: 'silent' | 'info' | 'warn' | 'error'
  } = {},
) {
  const l1 = fakeL1()
  const background: Array<Promise<unknown>> = []
  const env: RuntimeEnv = {
    secrets: {
      ...(options.accessKey === undefined ? {} : { ACCESS_KEY: options.accessKey }),
      ...(options.logLevel === undefined ? {} : { LOG_LEVEL: options.logLevel }),
    },
    cache: l1.like,
    waitUntil: (promise) => background.push(promise),
    upstream: options.upstream ?? null,
  }
  const registry = createRegistry()
  registry.use(
    options.needFixedIp === true
      ? { ...best, needFixedIp: true }
      : best,
  )
  const app = createApp(() => env, registry)
  return { app, l1, flush: () => Promise.allSettled(background) }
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

  it('304 保留 cache-control，且正确剥离 W/ 前缀匹配', async () => {
    const { app } = makeApp()
    const first = await app.request('https://feed.test/hackernews/best')
    const etag = first.headers.get('etag')!

    // 客户端发弱验证器（W/ 前缀）也应命中
    const weak = await app.request('https://feed.test/hackernews/best', {
      headers: { 'if-none-match': `W/${etag}` },
    })
    expect(weak.status).toBe(304)

    // 304 按 Hono 白名单保留头：cache-control 在列，last-modified 不在
    const inm = await app.request('https://feed.test/hackernews/best', {
      headers: { 'if-none-match': etag },
    })
    expect(inm.headers.get('cache-control')).toContain('max-age=')
    expect(inm.headers.get('last-modified')).toBeNull()
  })

  it('If-None-Match: * 通配符命中 304', async () => {
    const { app } = makeApp()
    await app.request('https://feed.test/hackernews/best')
    const res = await app.request('https://feed.test/hackernews/best', {
      headers: { 'if-none-match': '*' },
    })
    expect(res.status).toBe(304)
  })

  it('不匹配的 If-None-Match 返回 200 与新内容', async () => {
    const { app } = makeApp()
    const res = await app.request('https://feed.test/hackernews/best', {
      headers: { 'if-none-match': '"deadbeef"' },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('etag')).toMatch(/^"[0-9a-f]{32}"$/)
  })

  it('If-Modified-Since 不再支持（只发 IMS 的客户端得到 200）', async () => {
    const { app } = makeApp()
    await app.request('https://feed.test/hackernews/best')
    const res = await app.request('https://feed.test/hackernews/best', {
      headers: { 'if-modified-since': 'Thu, 31 Dec 2099 00:00:00 GMT' },
    })
    expect(res.status).toBe(200)
  })

  it('鉴权失败的请求即使带合法 INM 也不会 304', async () => {
    const { app } = makeApp({ accessKey: 'k' })
    const first = await app.request('https://feed.test/k/hackernews/best')
    const etag = first.headers.get('etag')!

    // 无 key
    const noKey = await app.request('https://feed.test/hackernews/best', {
      headers: { 'if-none-match': etag },
    })
    expect(noKey.status).toBe(403)

    // 错误 key
    const badKey = await app.request('https://feed.test/wrong/hackernews/best', {
      headers: { 'if-none-match': etag },
    })
    expect(badKey.status).toBe(403)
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

  it('404 for unknown route even with valid key', async () => {
    const { app } = makeApp({ accessKey: 'k' })
    const res = await app.request('https://feed.test/k/nope')
    expect(res.status).toBe(404)
  })

  it('does not accept ?key= on feed endpoints (prefix form only)', async () => {
    const { app } = makeApp({ accessKey: 'k' })
    // `?key=` 不再参与鉴权：路径里没有 token，等同于「key 缺失」→ 403
    const res = await app.request(`${BASE}?key=k`)
    expect(res.status).toBe(403)
  })

  it('serves public when key is not configured', async () => {
    const { app } = makeApp()
    const res = await app.request(BASE)
    expect(res.status).toBe(200)
  })

  it('404 when only a token is given without a route', async () => {
    const { app } = makeApp({ accessKey: 'k' })
    const res = await app.request('https://feed.test/k')
    expect(res.status).toBe(404)
  })

  it('decodes percent-encoded tokens before comparing', async () => {
    const { app } = makeApp({ accessKey: 'k y' })
    const res = await app.request('https://feed.test/k%20y/hackernews/best')
    expect(res.status).toBe(200)
  })

  it('uses the same cache entry for the same route', async () => {
    const { app } = makeApp({ accessKey: 'k' })
    await app.request(`https://feed.test/k/hackernews/best`)
    const calls = fetchMock.mock.calls.length
    const res = await app.request(`https://feed.test/k/hackernews/best`)
    expect(res.status).toBe(200)
    expect(fetchMock.mock.calls.length).toBe(calls)
  })
})

describe('cache fallback', () => {
  /** 把 L1 里的 payload 改成已过期（条目本身仍存活，模拟尚未驱逐） */
  async function expireL1Payloads(app: ReturnType<typeof makeApp>['app'], l1: ReturnType<typeof makeApp>['l1']) {
    await app.request('https://feed.test/hackernews/best')
    for (const [key, entry] of l1.store) {
      const payload = JSON.parse(entry.raw) as { expiresAt: number }
      payload.expiresAt = Date.now() - 1000
      l1.store.set(key, { raw: JSON.stringify(payload), expireAt: Date.now() + 60_000 })
    }
  }

  it('upstream 失败时返回上游错误（无 stale 兜底，阅读器自行处理）', async () => {
    const { app, l1 } = makeApp()
    await expireL1Payloads(app, l1)

    fetchMock.mockRejectedValue(new Error('upstream down'))
    const res = await app.request('https://feed.test/hackernews/best')

    // 有过期缓存也不再兜底：原样返回错误
    expect(res.status).toBe(502)
    expect(res.headers.get('x-tiny-feedhub-stale')).toBeNull()
  })

  it('502 when upstream fails with no cached value', async () => {
    const { app } = makeApp()
    fetchMock.mockRejectedValue(new Error('upstream down'))
    const res = await app.request('https://feed.test/hackernews/best')
    expect(res.status).toBe(502)
  })
})

describe('admin & routes api', () => {
  function makeAdminApp(
    options: {
      accessKey?: string
      secrets?: Record<string, string>
      upstream?: RuntimeEnv['upstream']
      needFixedIp?: boolean
    } = {},
  ) {
    const env: RuntimeEnv = {
      secrets: { ...(options.accessKey === undefined ? {} : { ACCESS_KEY: options.accessKey }), ...options.secrets },
      cache: null,
      waitUntil: () => {},
      upstream: options.upstream ?? null,
    }
    const registry = createRegistry()
    registry.use(options.needFixedIp === true ? { ...best, needFixedIp: true } : best)
    registry.use(
      {
        name: 'test/secured',
        path: '/test/secured',
        needSecrets: ['FOO_TOKEN'],
        load: async () => ({ title: 't', link: 'l', items: [] }),
      } satisfies RoutePlugin,
    )
    return { app: createApp(() => env, registry) }
  }

  it('serves the admin page at the root route', async () => {
    const { app } = makeAdminApp({ accessKey: 'k' })
    const res = await app.request('https://feed.test/')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/html')
    expect(await res.text()).toContain('tiny-feedhub 路由管理')
  })

  it('旧路径 /admin 302 到根路由', async () => {
    const { app } = makeAdminApp({ accessKey: 'k' })
    const res = await app.request('https://feed.test/admin')
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/')
  })

  it('GET /api/routes 不做鉴权（即使配置了 ACCESS_KEY）', async () => {
    const { app } = makeAdminApp({ accessKey: 'k' })
    // 管理端点只暴露路由元信息，不含凭证值，故不需要 key
    expect((await app.request('https://feed.test/api/routes')).status).toBe(200)
    expect((await app.request('https://feed.test/api/routes?key=wrong')).status).toBe(200)
    expect((await app.request('https://feed.test/api/routes?key=k')).status).toBe(200)
  })

  it('exposes resolved route config', async () => {
    const { app } = makeAdminApp({ accessKey: 'k', secrets: {} })
    const res = await app.request('https://feed.test/api/routes')
    const data = (await res.json()) as {
      routes: Array<{
        name: string
        path: string
        subscribePath: string
        ttl: number
        needSecrets: string[]
        missingSecrets: string[]
        needFixedIp: boolean
        usingFixedIp: boolean
        vars?: unknown
      }>
      system: { proxy: boolean }
    }

    const secured = data.routes.find((route) => route.name === 'test/secured')!
    expect(secured.path).toBe('/test/secured')
    // 订阅链接模板已经含 ACCESS_KEY 前缀，管理页只需替换 :param
    expect(secured.subscribePath).toBe('/k/test/secured')
    expect(secured.needSecrets).toEqual(['FOO_TOKEN'])
    expect(secured.missingSecrets).toEqual(['FOO_TOKEN'])
    expect(data.routes.find((route) => route.name === 'hackernews/best')).toMatchObject({
      ttl: 1800,
      needSecrets: [],
      missingSecrets: [],
      subscribePath: '/k/hackernews/best',
    })
  })

  it('未配置 ACCESS_KEY（公开模式）时订阅路径不带前缀', async () => {
    const { app } = makeAdminApp({ secrets: {} })
    const data = (await (await app.request('https://feed.test/api/routes')).json()) as {
      routes: Array<{ name: string; subscribePath: string }>
    }

    expect(data.routes.find((route) => route.name === 'test/secured')!.subscribePath).toBe('/test/secured')
  })

  it('system.proxy 反映是否配置了固定 IP 代理', async () => {
    const noProxy = makeAdminApp({ secrets: {} })
    const a = (await (await noProxy.app.request('https://feed.test/api/routes')).json()) as {
      system: { proxy: boolean }
    }
    expect(a.system.proxy).toBe(false)

    const withProxy = makeAdminApp({
      secrets: {},
      upstream: async () => new Response('ok'),
    })
    const b = (await (await withProxy.app.request('https://feed.test/api/routes')).json()) as {
      system: { proxy: boolean }
    }
    expect(b.system.proxy).toBe(true)
  })

  it('GET /api/proxy-check：未配代理时返回 configured=false', async () => {
    const { app } = makeAdminApp({ secrets: {} })
    const res = await app.request('https://feed.test/api/proxy-check')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ configured: false, ok: false })
  })

  it('GET /api/proxy-check：经代理探活成功时返回出口 IP', async () => {
    // 假代理：收到 ip-echo 请求就返回纯文本 IP
    const upstream = async () => new Response('203.0.113.7', { headers: { 'content-type': 'text/plain' } })
    const { app } = makeAdminApp({ secrets: {}, upstream })

    const res = await app.request('https://feed.test/api/proxy-check')
    expect(res.status).toBe(200)
    const body = (await res.json()) as { configured: boolean; ok: boolean; ip?: string; ms?: number }
    expect(body.configured).toBe(true)
    expect(body.ok).toBe(true)
    expect(body.ip).toBe('203.0.113.7')
    expect(typeof body.ms).toBe('number')
  })

  it('GET /api/proxy-check：代理返回非 2xx 时 ok=false 并带状态码', async () => {
    const upstream = async () => new Response('denied', { status: 407 })
    const { app } = makeAdminApp({ secrets: {}, upstream })

    const body = (await (await app.request('https://feed.test/api/proxy-check')).json()) as {
      ok: boolean
      error?: string
    }
    expect(body.ok).toBe(false)
    expect(body.error).toContain('407')
  })

  it('GET /api/proxy-check：403 时提示白名单未放行（区分于代理故障）', async () => {
    // 转发服务因 ALLOW_HOSTS 不含探活域名而拒绝
    const upstream = async () => new Response('host not allowed: icanhazip.com', { status: 403 })
    const { app } = makeAdminApp({ secrets: {}, upstream })

    const body = (await (await app.request('https://feed.test/api/proxy-check')).json()) as {
      ok: boolean
      error?: string
    }
    expect(body.ok).toBe(false)
    expect(body.error).toContain('白名单未放行')
    // 带上转发服务返回的具体原因
    expect(body.error).toContain('host not allowed')
  })

  it('GET /api/proxy-check：代理不可达时 ok=false 并带错误信息', async () => {
    const upstream = async () => {
      throw new Error('ECONNREFUSED 127.0.0.1:3128')
    }
    const { app } = makeAdminApp({ secrets: {}, upstream })

    const body = (await (await app.request('https://feed.test/api/proxy-check')).json()) as {
      ok: boolean
      error?: string
    }
    expect(body.ok).toBe(false)
    expect(body.error).toContain('ECONNREFUSED')
  })

  it('GET /api/proxy-check：返回内容不是 IP 视为失败', async () => {
    const upstream = async () => new Response('<html>error page</html>')
    const { app } = makeAdminApp({ secrets: {}, upstream })

    const body = (await (await app.request('https://feed.test/api/proxy-check')).json()) as {
      ok: boolean
      error?: string
    }
    expect(body.ok).toBe(false)
    expect(body.error).toContain('不是 IP')
  })

  it('needFixedIp / usingFixedIp 反映每个路由的实际出口', async () => {
    // 配了代理：声明 needFixedIp 的路由 → usingFixedIp = true
    const withProxy = makeAdminApp({ secrets: {}, upstream: async () => new Response('ok'), needFixedIp: true })
    const a = (await (await withProxy.app.request('https://feed.test/api/routes')).json()) as {
      routes: Array<{ name: string; needFixedIp: boolean; usingFixedIp: boolean }>
    }
    expect(a.routes[0]).toMatchObject({ needFixedIp: true, usingFixedIp: true })

    // 未配代理：声明了但实际降级
    const noProxy = makeAdminApp({ secrets: {}, needFixedIp: true })
    const b = (await (await noProxy.app.request('https://feed.test/api/routes')).json()) as {
      routes: Array<{ name: string; needFixedIp: boolean; usingFixedIp: boolean }>
    }
    expect(b.routes[0]).toMatchObject({ needFixedIp: true, usingFixedIp: false })
  })

  it('public mode 同样可访问 /api/routes', async () => {
    const { app } = makeAdminApp()
    const res = await app.request('https://feed.test/api/routes')
    expect(res.status).toBe(200)
  })

  it('GET /api/bili/user 按 uid 返回用户名', async () => {
    const { app } = makeAdminApp({
      secrets: {},
      upstream: async () =>
        Response.json({ code: 0, data: { card: { mid: '206214', name: '灵茶山艾府' }, follower: 234124 } }),
    })

    const res = await app.request('https://feed.test/api/bili/user?uid=206214')

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, uid: '206214', name: '灵茶山艾府', follower: 234124 })
  })

  it('GET /api/bili/user 对不存在的 ID 返回可读原因', async () => {
    const { app } = makeAdminApp({
      secrets: {},
      upstream: async () => Response.json({ code: -404, message: '啥都木有', data: null }),
    })

    const res = await app.request('https://feed.test/api/bili/user?uid=999999999999')

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: false, code: -404, error: '该 ID 不存在' })
  })

  it('GET /api/bili/user 拒绝非数字 uid（不向上游发请求）', async () => {
    let called = false
    const { app } = makeAdminApp({
      secrets: {},
      upstream: async () => {
        called = true
        return Response.json({ code: 0 })
      },
    })

    const res = await app.request('https://feed.test/api/bili/user?uid=abc')

    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ ok: false, error: 'uid 必须是纯数字' })
    expect(called).toBe(false)
  })
})

describe('needFixedIp', () => {
  /** 记录调用但不真正发请求的假上游 */
  function fakeUpstream(tag: string) {
    const calls: string[] = []
    const fn = async (input: string | URL) => {
      calls.push(String(input))
      const url = String(input)
      if (url.includes('beststories.json')) return Response.json(STORY_IDS)
      const id = Number(/item\/(\d+)\.json/.exec(url)?.[1])
      return Response.json({ ...hnItem(id), title: `${tag}-${id}` })
    }
    return { fn, calls }
  }

  it('声明 needFixedIp 且配了代理 → 走代理', async () => {
    const proxy = fakeUpstream('via-proxy')
    const { app } = makeApp({ needFixedIp: true, upstream: proxy.fn })

    const res = await app.request('https://feed.test/hackernews/best')

    expect(res.status).toBe(200)
    expect(proxy.calls).toHaveLength(1 + STORY_IDS.length)
    // 全局 fetch 未被调用（说明没走默认出口）
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await res.text()).toContain('via-proxy-1')
  })

  it('声明 needFixedIp 但未配代理 → 静默降级为默认出口，并记 warn', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { app } = makeApp({ needFixedIp: true, upstream: null, logLevel: 'warn' })

    const res = await app.request('https://feed.test/hackernews/best')

    expect(res.status).toBe(200)
    // 降级后走全局 fetch，请求不被阻塞
    expect(fetchMock).toHaveBeenCalled()
    // 有一条明确的降级告警，便于发现「以为走代理其实没走」
    const line = warn.mock.calls.map((c) => JSON.stringify(c[0])).join('\n')
    expect(line).toContain('fixedIp')
    expect(line).toContain('降级')
    warn.mockRestore()
  })

  it('未声明 needFixedIp → 即使配了代理也不用', async () => {
    const proxy = fakeUpstream('via-proxy')
    const { app } = makeApp({ needFixedIp: false, upstream: proxy.fn })

    const res = await app.request('https://feed.test/hackernews/best')

    expect(res.status).toBe(200)
    expect(proxy.calls).toHaveLength(0)
    expect(fetchMock).toHaveBeenCalled()
  })
})
