import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { App } from './App'
import type { RoutesResponse } from './types'

const sample: RoutesResponse = {
  routes: [
    {
      name: 'bilibili/user-video',
      path: '/bilibili/user/video/:uid',
      subscribePath: '/k/bilibili/user/video/:uid',
      ttl: 3600,
      needSecrets: ['BILIBILI_COOKIE'],
      missingSecrets: [],
      needFixedIp: true,
      usingFixedIp: false,
    },
  ],
  system: { proxy: false },
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function stubFetch(impl: (input: string) => Promise<Response>) {
  const mock = vi.fn(impl)
  vi.stubGlobal('fetch', mock)
  return mock
}

/** 按路径分发的 fetch 桩：/api/routes 与 /api/proxy-check 各自返回 */
function stubRoutesAndProbe(probe: unknown) {
  const mock = vi.fn(async (input: string) => {
    if (String(input).includes('/proxy-check')) return Response.json(probe)
    // 探活用例需要 proxy=true 才会显示按钮
    return Response.json({ ...sample, system: { proxy: true } })
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

describe('App', () => {
  it('挂载后自动拉取 /api/routes，无需输入 ACCESS_KEY', async () => {
    const mock = stubFetch(async () => Response.json(sample))

    render(<App />)

    // 没有 ACCESS_KEY 输入框
    expect(screen.queryByPlaceholderText('ACCESS_KEY')).toBeNull()
    expect(screen.queryByLabelText('ACCESS_KEY')).toBeNull()

    // 自动请求，且不带 query string
    await waitFor(() => expect(mock).toHaveBeenCalledWith('/api/routes'))
    expect(await screen.findByText('bilibili/user-video')).toBeDefined()
    expect(screen.getByText('1')).toBeDefined()
    // system.proxy = false → 显示未配置
    expect(screen.getByText('未配置（默认出口）')).toBeDefined()
  })

  it('代理已配置时显示「已配置」', async () => {
    stubFetch(async () => Response.json({ ...sample, system: { proxy: true } }))

    render(<App />)

    // 「已配置」也会出现在凭证列，用 status 区定位代理状态
    const status = await screen.findByText(/代理：/)
    expect(status.textContent).toContain('已配置')
    expect(status.textContent).not.toContain('未配置')
  })

  it('请求失败时展示错误与重试按钮', async () => {
    stubFetch(async () => new Response('boom', { status: 500 }))

    render(<App />)

    expect(await screen.findByText(/请求失败：HTTP 500/)).toBeDefined()
    expect(screen.getByText('重试')).toBeDefined()
  })

  it('重试按钮会重新请求', async () => {
    let calls = 0
    const mock = stubFetch(async () => {
      calls++
      return calls === 1 ? new Response('boom', { status: 500 }) : Response.json(sample)
    })

    render(<App />)
    await screen.findByText(/请求失败/)

    screen.getByText('重试').click()

    expect(await screen.findByText('bilibili/user-video')).toBeDefined()
    expect(mock).toHaveBeenCalledTimes(2)
  })
})

describe('代理连通性测试', () => {
  it('未配置代理时不显示测试按钮', async () => {
    stubFetch(async () => Response.json(sample))   // system.proxy = false
    render(<App />)
    await screen.findByText('bilibili/user-video')
    expect(screen.queryByText('测试连通性')).toBeNull()
  })

  it('配置了代理时显示测试按钮，点击后展示出口 IP', async () => {
    stubRoutesAndProbe({ configured: true, ok: true, ip: '203.0.113.7', ms: 42 })
    render(<App />)

    const btn = await screen.findByText('测试连通性')
    btn.click()

    expect(await screen.findByText('203.0.113.7')).toBeDefined()
    expect(screen.getByText(/通 · 出口 IP/)).toBeDefined()
    expect(screen.getByText(/42ms/)).toBeDefined()
  })

  it('探活失败时展示原因', async () => {
    stubRoutesAndProbe({ configured: true, ok: false, error: 'HTTP 407' })
    render(<App />)

    ;(await screen.findByText('测试连通性')).click()

    expect(await screen.findByText(/不通/)).toBeDefined()
    expect(screen.getByText(/HTTP 407/)).toBeDefined()
  })

  it('被白名单拦截时给出可操作的提示', async () => {
    stubRoutesAndProbe({
      configured: true,
      ok: false,
      error: 'icanhazip.com: 白名单未放行 host not allowed: icanhazip.com',
    })
    render(<App />)

    ;(await screen.findByText('测试连通性')).click()

    expect(await screen.findByText(/被白名单拦截/)).toBeDefined()
    expect(screen.getByText(/ALLOW_HOSTS/)).toBeDefined()
  })

  it('不会在挂载时自动探活', async () => {
    const mock = stubRoutesAndProbe({ configured: true, ok: true, ip: '1.1.1.1' })
    render(<App />)
    await screen.findByText('bilibili/user-video')

    // 只调过 /api/routes
    const calls = mock.mock.calls.map((c) => String(c[0]))
    expect(calls.some((c) => c.includes('/proxy-check'))).toBe(false)
  })
})

  it('被白名单拦截时给出可操作的提示', async () => {
    stubRoutesAndProbe({
      configured: true,
      ok: false,
      error: 'icanhazip.com: 白名单未放行 host not allowed: icanhazip.com',
    })
    render(<App />)

    ;(await screen.findByText('测试连通性')).click()

    expect(await screen.findByText(/被白名单拦截/)).toBeDefined()
    expect(screen.getByText(/ALLOW_HOSTS/)).toBeDefined()
  })
