import { describe, expect, it, vi } from 'vitest'
import { createLogger, type KVLike, type RouteContext, type RuntimeEnv } from '@tiny-feedhub/core'
import { userVideo } from '../src/index'

const NAV_BODY = {
  code: 0,
  data: {
    isLogin: true,
    wbi_img: {
      img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',
      sub_url: 'https://i0.hdslb.com/bfs/wbi/4932ccb017c6b84ba09a8bfdd1b7e3c4.png',
    },
  },
}

const SPI_BODY = { code: 0, data: { b_3: 'buvid3-fixture', b_4: 'buvid4-fixture' } }

const VLIST_BODY = {
  code: 0,
  message: 'OK',
  data: {
    list: {
      vlist: [
        {
          bvid: 'BV1xx411c7mD',
          aid: 100,
          title: '视频 A & 标题',
          description: '第一行\n第二行 <html>',
          pic: 'http://i0.hdslb.com/bfs/archive/cover.jpg',
          created: 1725600000,
          length: '4:12',
          play: 12345,
          video_review: 67,
          author: '测试UP主',
        },
        { bvid: 'BV1yy411c7mE', aid: 101, title: '视频 B', created: 1725600060 },
      ],
    },
  },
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

interface FetchCall {
  url: string
  headers: Record<string, string>
}

const isNav = (url: string) => url.includes('/x/web-interface/nav')
const isSpi = (url: string) => url.includes('finger/spi')
const isArcSearch = (url: string) => url.includes('/x/space/wbi/arc/search')

interface RenderCall {
  url: string
  opts?: { cookies?: string }
}

/** nav/spi 返回 fixture；arc 由 options.arc 决定（attempt 为 arc 全局请求序号） */
function makeCtx(options: {
  secrets?: Record<string, string>
  kv?: KVLike
  arc: (call: FetchCall, attempt: number) => Response
  spi?: (call: FetchCall, attempt: number) => Response
  renderPage?: (url: string, opts?: { cookies?: string }) => Promise<string>
}) {
  const calls: FetchCall[] = []
  const renders: RenderCall[] = []
  const env: RuntimeEnv = {
    secrets: { BILIBILI_COOKIE: 'SESSDATA=fixture-cookie', ...options.secrets },
    cache: null,
    kv: options.kv ?? null,
    waitUntil: () => {},
    renderer: null,
  }
  let arcAttempts = 0
  let spiAttempts = 0
  const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {}
    new Headers(init?.headers ?? undefined).forEach((value, key) => {
      headers[key] = value
    })
    const call: FetchCall = { url: String(input), headers }
    calls.push(call)
    if (isNav(call.url)) return Response.json(NAV_BODY)
    if (isSpi(call.url)) {
      spiAttempts += 1
      return options.spi?.(call, spiAttempts) ?? Response.json(SPI_BODY)
    }
    arcAttempts += 1
    return options.arc(call, arcAttempts)
  })
  const ctx: RouteContext = {
    params: { uid: '206214' },
    query: new URLSearchParams(),
    cfg: {},
    env,
    fetch: fetchMock as unknown as RouteContext['fetch'],
    parseHtml: async () => {
      throw new Error('unused')
    },
    renderPage:
      options.renderPage === undefined
        ? undefined
        : async (url, opts) => {
            renders.push({ url, opts })
            return options.renderPage!(url, opts)
          },
    log: createLogger({ test: 'plugin-bilibili' }),
  }
  const arcCalls = () => calls.filter((call) => isArcSearch(call.url))
  const spiCalls = () => calls.filter((call) => isSpi(call.url))
  const navCount = () => calls.filter((call) => isNav(call.url)).length
  return { ctx, calls, fetchMock, arcCalls, spiCalls, navCount, renders }
}

describe('bilibili/user-video', () => {
  it('signs arc/search and builds FeedData (SESSDATA direct, no spi on happy path)', async () => {
    const { ctx, arcCalls, spiCalls } = makeCtx({
      arc: () => Response.json(VLIST_BODY),
    })

    const feed = await userVideo.load(ctx)

    const arc = arcCalls()[0]!
    expect(arc.url).toContain('/x/space/wbi/arc/search?')
    expect(arc.url).toContain('keyword=&mid=206214&order=pubdate&order_avoided=true&platform=web&pn=1&ps=30&tid=0&web_location=1550101&wts=')
    expect(arc.url).toMatch(/w_rid=[0-9a-f]{32}$/)
    expect(arc.headers.cookie).toContain('SESSDATA=fixture-cookie')
    expect(arc.headers.referer).toBe('https://space.bilibili.com/206214/')
    expect(arc.headers.origin).toBe('https://space.bilibili.com')
    expect(arc.headers['accept-language']).toContain('zh-CN')
    expect(spiCalls()).toHaveLength(0) // fast path 不取 buvid

    expect(feed.title).toBe('测试UP主 的 bilibili 投稿')
    expect(feed.link).toBe('https://space.bilibili.com/206214/video')
    expect(feed.items).toHaveLength(2)

    const first = feed.items[0]
    expect(first.title).toBe('视频 A & 标题')
    expect(first.link).toBe('https://www.bilibili.com/video/BV1xx411c7mD')
    expect(first.guid).toBe('bilibili-BV1xx411c7mD')
    expect(first.pubDate).toBeInstanceOf(Date)
    expect(first.author).toBe('测试UP主')
    expect(first.description).toContain('<img src="https://i0.hdslb.com/bfs/archive/cover.jpg">')
    expect(first.description).toContain('时长 4:12')
    expect(first.description).toContain('播放 12345')
    expect(first.description).toContain('弹幕 67')
    expect(first.description).toContain('第一行<br>第二行 &lt;html&gt;')

    // meta 字段缺失的 item 也要正常产出
    expect(feed.items[1].link).toBe('https://www.bilibili.com/video/BV1yy411c7mE')
    expect(feed.items[1].description).not.toContain('时长')
  })

  it('caches wbi keys in KV across loads (nav once, spi never)', async () => {
    const kv = fakeKV()
    const { ctx, navCount, spiCalls } = makeCtx({
      kv: kv.like,
      arc: () => Response.json(VLIST_BODY),
    })

    await userVideo.load(ctx)
    await userVideo.load(ctx)

    expect(navCount()).toBe(1)
    expect(spiCalls()).toHaveLength(0)
    expect(kv.store.has('bili:wbi:v1')).toBe(true)
  })

  it('falls back to spi buvid after the first round is gated, then succeeds', async () => {
    const { ctx, arcCalls, spiCalls } = makeCtx({
      arc: (call, attempt) => {
        if (attempt <= 3) return new Response('<html>gate</html>', { status: 412 })
        return Response.json(VLIST_BODY)
      },
    })

    const feed = await userVideo.load(ctx)

    expect(feed.items).toHaveLength(2)
    expect(arcCalls()).toHaveLength(4) // 第一轮 3 次全被拦 + 第二轮首次成功
    expect(spiCalls()).toHaveLength(1)
    expect(spiCalls()[0]!.headers.cookie).toContain('SESSDATA=fixture-cookie')
    expect(arcCalls()[3]!.headers.cookie).toContain('buvid3=buvid3-fixture')
  })

  it('tolerates spi being gated and still surfaces UpstreamRateLimited', async () => {
    const { ctx, arcCalls, spiCalls } = makeCtx({
      arc: () => new Response('<html>gate</html>', { status: 412 }),
      spi: () => new Response('<html>gate</html>', { status: 412 }),
    })

    await expect(userVideo.load(ctx)).rejects.toMatchObject({ code: 'upstream_rate_limited' })
    expect(arcCalls()).toHaveLength(3) // buvid 拿不到 → 无第二轮
    expect(spiCalls()).toHaveLength(3) // spi 自己也重试了 3 次
  }, 30_000)

  it('does not run a second round when the cookie already contains buvid3', async () => {
    const { ctx, arcCalls, spiCalls } = makeCtx({
      secrets: { BILIBILI_COOKIE: 'SESSDATA=fixture; buvid3=user-buvid' },
      arc: () => new Response('<html>gate</html>', { status: 412 }),
    })

    await expect(userVideo.load(ctx)).rejects.toMatchObject({ code: 'upstream_rate_limited' })
    expect(arcCalls()).toHaveLength(3)
    expect(spiCalls()).toHaveLength(0)
  })

  it('retries within a single round when the gate lets a later attempt through', async () => {
    const { ctx, arcCalls, spiCalls } = makeCtx({
      arc: (call, attempt) => (attempt === 2 ? Response.json(VLIST_BODY) : new Response('<html>gate</html>', { status: 412 })),
    })

    const feed = await userVideo.load(ctx)
    expect(feed.items).toHaveLength(2)
    expect(arcCalls()).toHaveLength(2)
    expect(spiCalls()).toHaveLength(0)
  })

  it('refreshes wbi keys and retries once on -403', async () => {
    const { ctx, navCount } = makeCtx({
      arc: (call, attempt) => (attempt === 1 ? Response.json({ code: -403, message: '校验失败' }) : Response.json(VLIST_BODY)),
    })

    const feed = await userVideo.load(ctx)
    expect(feed.items).toHaveLength(2)
    expect(navCount()).toBe(2)
  })

  it('maps -101 to expired credential', async () => {
    const { ctx } = makeCtx({
      arc: () => Response.json({ code: -101, message: '账号未登录' }),
    })
    await expect(userVideo.load(ctx)).rejects.toMatchObject({
      code: 'credential_error',
      extra: { cred_expired: true },
    })
  })

  it('maps unknown codes to UpstreamError', async () => {
    const { ctx } = makeCtx({
      arc: () => Response.json({ code: -404, message: '啥都木有' }),
    })
    await expect(userVideo.load(ctx)).rejects.toMatchObject({
      code: 'upstream_error',
      message: expect.stringContaining('code=-404'),
    })
  })

  it('scales ps with limit query, capped at 50', async () => {
    const loadWithLimit = async (limit: string) => {
      const { ctx, arcCalls } = makeCtx({ arc: () => Response.json(VLIST_BODY) })
      ctx.query = new URLSearchParams(`limit=${limit}`)
      await userVideo.load(ctx)
      return arcCalls()[0]!.url
    }
    expect(await loadWithLimit('5')).toContain('ps=5&')
    expect(await loadWithLimit('100')).toContain('ps=50&')
  })
})

// ---------------------------------------------------------------------------
// 渲染路径（ctx.renderPage 存在）：CF 出口被 WAF 封锁时的浏览器渲染方案
// ---------------------------------------------------------------------------

const preWrap = (body: unknown) => `<html><body><pre>${JSON.stringify(body)}</pre></body></html>`
const GATE_HTML = '<html><body>bilibili 412 gate</body></html>'

describe('bilibili/user-video (renderer path)', () => {
  it('renders nav then signed arc/search and builds FeedData with cookie injection', async () => {
    const { ctx, renders } = makeCtx({
      arc: () => Response.json(VLIST_BODY),
      renderPage: (url) => Promise.resolve(url.includes('/nav') ? preWrap(NAV_BODY) : preWrap(VLIST_BODY)),
    })

    const feed = await userVideo.load(ctx)

    expect(renders).toHaveLength(2)
    expect(renders[0]!.url).toBe('https://api.bilibili.com/x/web-interface/nav')
    expect(renders[0]!.opts?.cookies).toContain('SESSDATA=fixture-cookie')
    expect(renders[1]!.url).toContain('/x/space/wbi/arc/search?')
    expect(renders[1]!.url).toMatch(/w_rid=[0-9a-f]{32}$/)
    expect(renders[1]!.opts?.cookies).toContain('SESSDATA=fixture-cookie')

    expect(feed.title).toBe('测试UP主 的 bilibili 投稿')
    expect(feed.items).toHaveLength(2)
    expect(feed.items[0]!.link).toBe('https://www.bilibili.com/video/BV1xx411c7mD')
  })

  it('retries gate renders (non-JSON html) within attempts', async () => {
    let arcRenders = 0
    const { ctx } = makeCtx({
      arc: () => Response.json(VLIST_BODY),
      renderPage: (url) => {
        if (!url.includes('/nav')) {
          arcRenders += 1
          if (arcRenders === 1) return Promise.resolve(GATE_HTML)
        }
        return Promise.resolve(url.includes('/nav') ? preWrap(NAV_BODY) : preWrap(VLIST_BODY))
      },
    })

    const feed = await userVideo.load(ctx)
    expect(feed.items).toHaveLength(2)
    expect(arcRenders).toBe(2)
  })

  it('refreshes wbi keys via render on -403', async () => {
    let arcRenders = 0
    const { ctx, renders } = makeCtx({
      arc: () => Response.json(VLIST_BODY),
      renderPage: (url) => {
        if (url.includes('/nav')) return Promise.resolve(preWrap(NAV_BODY))
        arcRenders += 1
        return Promise.resolve(arcRenders === 1 ? preWrap({ code: -403, message: '校验失败' }) : preWrap(VLIST_BODY))
      },
    })

    const feed = await userVideo.load(ctx)
    expect(feed.items).toHaveLength(2)
    // nav 渲染两次：首次 + -403 触发强制刷新
    expect(renders.filter((render) => render.url.includes('/nav'))).toHaveLength(2)
  })

  it('throws UpstreamRateLimited when all arc renders are gated', async () => {
    const { ctx } = makeCtx({
      arc: () => Response.json(VLIST_BODY),
      renderPage: (url) => Promise.resolve(url.includes('/nav') ? preWrap(NAV_BODY) : GATE_HTML),
    })

    await expect(userVideo.load(ctx)).rejects.toMatchObject({ code: 'upstream_rate_limited' })
  })
})
