import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UpstreamError } from '@tiny-feedhub/core'
import { browserlessRenderer } from '../src/browser/browserless'
import { cfBrowserRestRenderer } from '../src/browser/cf-browser-rest'
import { createRenderer } from '../src/browser'

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('createRenderer（配置解析）', () => {
  it('RENDERER_ENDPOINT 优先 → 自建 Browserless 驱动', () => {
    const renderer = createRenderer({ RENDERER_ENDPOINT: 'http://10.0.0.5:3000', RENDERER_ACCOUNT_ID: 'a', RENDERER_API_TOKEN: 't' })
    expect(renderer).not.toBeNull()
  })

  it('无 ENDPOINT 但有 CF 凭证 → CF 驱动', () => {
    const renderer = createRenderer({ RENDERER_ACCOUNT_ID: 'acc', RENDERER_API_TOKEN: 'tok' })
    expect(renderer).not.toBeNull()
  })

  it('都未配置 → null（直连路径）', () => {
    expect(createRenderer({})).toBeNull()
  })

  it('RENDERER_DRIVER=off 强制停用', () => {
    expect(createRenderer({ RENDERER_DRIVER: 'off', RENDERER_ENDPOINT: 'http://x' })).toBeNull()
  })

  it('显式指定驱动但字段缺失 → null 并告警', () => {
    expect(createRenderer({ RENDERER_DRIVER: 'browserless' })).toBeNull()
    expect(createRenderer({ RENDERER_DRIVER: 'cf-browser-rest' })).toBeNull()
  })
})

describe('browserlessRenderer', () => {
  it('POST {endpoint}/content，payload 含 url/waitForTimeout/cookies（注册域）', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>ok</html>', { status: 200 }))
    const renderer = browserlessRenderer({ endpoint: 'http://10.0.0.5:3000/', token: 'secret' })

    const html = await renderer.render('https://api.bilibili.com/x/web-interface/nav', { cookies: 'SESSDATA=abc; buvid3=x' })

    expect(html).toBe('<html>ok</html>')
    const [target, init] = fetchMock.mock.calls[0]!
    expect(target).toBe('http://10.0.0.5:3000/content?token=secret')
    expect(init?.method).toBe('POST')
    const payload = JSON.parse(init!.body as string)
    expect(payload.url).toBe('https://api.bilibili.com/x/web-interface/nav')
    expect(payload.waitForTimeout).toBe(5000)
    expect(payload.cookies).toEqual([
      { name: 'SESSDATA', value: 'abc', domain: '.bilibili.com', path: '/' },
      { name: 'buvid3', value: 'x', domain: '.bilibili.com', path: '/' },
    ])
  })

  it('4xx 直接失败', async () => {
    fetchMock.mockResolvedValueOnce(new Response('bad request', { status: 400 }))
    const renderer = browserlessRenderer({ endpoint: 'http://10.0.0.5:3000' })
    await expect(renderer.render('https://example.com')).rejects.toBeInstanceOf(UpstreamError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('5xx 重试后仍失败则抛错', async () => {
    fetchMock.mockImplementation(async () => new Response('boom', { status: 502 }))
    const renderer = browserlessRenderer({ endpoint: 'http://10.0.0.5:3000' })
    await expect(renderer.render('https://example.com')).rejects.toThrow(/502/)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  }, 30_000)
})

describe('cfBrowserRestRenderer', () => {
  it('POST REST 端点并返回渲染内容', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true, result: '<html>ok</html>' }))
    const renderer = cfBrowserRestRenderer({ accountId: 'acc', apiToken: 'tok' })

    const html = await renderer.render('https://api.bilibili.com/x/web-interface/nav', { cookies: 'SESSDATA=abc' })

    expect(html).toBe('<html>ok</html>')
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/acc/browser-rendering/content')
    const payload = JSON.parse(init!.body as string)
    expect(payload.cookies).toEqual([{ name: 'SESSDATA', value: 'abc', domain: '.bilibili.com', path: '/' }])
  })

  it('限流（2001）重试后成功', async () => {
    fetchMock
      .mockImplementationOnce(async () => jsonResponse({ success: false, errors: [{ code: 2001, message: 'Rate limit exceeded' }] }))
      .mockImplementationOnce(async () => jsonResponse({ success: true, result: 'page' }))
    const renderer = cfBrowserRestRenderer({ accountId: 'acc', apiToken: 'tok' })

    const html = await renderer.render('https://example.com')
    expect(html).toBe('page')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  }, 30_000)

  it('限流重试耗尽后抛 UpstreamError（每次返回新 Response）', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ success: false, errors: [{ code: 2001, message: 'Rate limit exceeded' }] }))
    const renderer = cfBrowserRestRenderer({ accountId: 'acc', apiToken: 'tok' })

    await expect(renderer.render('https://example.com')).rejects.toBeInstanceOf(UpstreamError)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  }, 30_000)

  it('硬错误直接抛出', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: false, errors: [{ code: 10000, message: 'bad token' }] }))
    const renderer = cfBrowserRestRenderer({ accountId: 'acc', apiToken: 'tok' })
    await expect(renderer.render('https://example.com')).rejects.toThrow(/bad token/)
  })
})
