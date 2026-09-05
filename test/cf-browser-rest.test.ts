import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UpstreamError } from '@tiny-feedhub/core'
import { cfBrowserRestRenderer } from '../src/platform/cf-browser-rest'

const ACCOUNT = 'abc123'
const TOKEN = 'token-xyz'
const ENDPOINT = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/browser-rendering/content`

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

describe('cfBrowserRestRenderer', () => {
  it('posts to the REST endpoint and returns rendered content', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true, result: '<html>ok</html>' }))
    const renderer = cfBrowserRestRenderer(ACCOUNT, TOKEN)

    const html = await renderer.render('https://api.bilibili.com/x/web-interface/nav', { cookies: 'SESSDATA=abc; buvid3=x' })

    expect(html).toBe('<html>ok</html>')
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(ENDPOINT)
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({ authorization: `Bearer ${TOKEN}` })
    const payload = JSON.parse(init!.body as string)
    expect(payload.url).toBe('https://api.bilibili.com/x/web-interface/nav')
    // cookie 注入为浏览器 cookie 对象；domain 必须是注册域（gaia 挑战需要跨子域 Cookie）
    expect(payload.cookies).toEqual([
      { name: 'SESSDATA', value: 'abc', domain: '.bilibili.com', path: '/' },
      { name: 'buvid3', value: 'x', domain: '.bilibili.com', path: '/' },
    ])
  })

  it('retries on rate limit (2001) and succeeds', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ success: false, errors: [{ code: 2001, message: 'Rate limit exceeded' }] }))
      .mockResolvedValueOnce(jsonResponse({ success: true, result: 'page' }))
    const renderer = cfBrowserRestRenderer(ACCOUNT, TOKEN)

    const html = await renderer.render('https://example.com')
    expect(html).toBe('page')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  }, 30_000)

  it('throws UpstreamError after exhausting rate-limit retries', async () => {
    // 注意：必须每次返回新的 Response 实例（Response body 只能读一次）
    fetchMock.mockImplementation(async () =>
      jsonResponse({ success: false, errors: [{ code: 2001, message: 'Rate limit exceeded' }] }),
    )
    const renderer = cfBrowserRestRenderer(ACCOUNT, TOKEN)

    await expect(renderer.render('https://example.com')).rejects.toBeInstanceOf(UpstreamError)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  }, 30_000)

  it('throws UpstreamError on hard API errors', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: false, errors: [{ code: 10000, message: 'bad token' }] }))
    const renderer = cfBrowserRestRenderer(ACCOUNT, TOKEN)
    await expect(renderer.render('https://example.com')).rejects.toThrow(/bad token/)
  })
})
