import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SubscribeButton, buildSubscribeUrl, paramNames } from './SubscribeButton'
import type { RouteInfo } from './types'

const route = (over: Partial<RouteInfo> = {}): RouteInfo => ({
  name: 'hackernews/best',
  path: '/hackernews/best',
  subscribePath: '/k/hackernews/best',
  ttl: 1800,
  needSecrets: [],
  missingSecrets: [],
  needFixedIp: false,
  usingFixedIp: false,
  ...over,
})

const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined)

beforeEach(() => {
  writeText.mockClear()
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('paramNames / buildSubscribeUrl', () => {
  it('提取路径参数并去重', () => {
    expect(paramNames('/bilibili/user/video/:uid')).toEqual(['uid'])
    expect(paramNames('/a/:x/b/:y/:x')).toEqual(['x', 'y'])
    expect(paramNames('/hackernews/best')).toEqual([])
  })

  it('替换参数并做 URL 编码', () => {
    expect(buildSubscribeUrl('/k/bilibili/user/video/:uid', { uid: '206214' })).toBe(
      'http://localhost:3000/k/bilibili/user/video/206214',
    )
    expect(buildSubscribeUrl('/k/search/:q', { q: 'a b/c' })).toBe('http://localhost:3000/k/search/a%20b%2Fc')
  })
})

describe('SubscribeButton', () => {
  it('无参数时一键复制完整订阅链接', async () => {
    render(<SubscribeButton route={route()} />)

    fireEvent.click(screen.getByText('复制链接'))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('http://localhost:3000/k/hackernews/best'))
    // 复制成功后短暂反馈
    expect(await screen.findByText('已复制')).toBeDefined()
  })

  it('有路径参数时弹出表单，填全之前不能复制', async () => {
    render(
      <SubscribeButton
        route={route({
          name: 'bilibili/user-video',
          path: '/bilibili/user/video/:uid',
          subscribePath: '/k/bilibili/user/video/:uid',
        })}
      />,
    )

    fireEvent.click(screen.getByText('复制链接'))

    expect(await screen.findByText('填写路径参数')).toBeDefined()
    const copyButton = screen.getByText('复制').closest('button')!
    expect(copyButton.disabled).toBe(true)
    expect(writeText).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('uid'), { target: { value: '206214' } })

    expect(copyButton.disabled).toBe(false)
    fireEvent.click(copyButton)

    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('http://localhost:3000/k/bilibili/user/video/206214'),
    )
  })

  it('输入为空（仅空格）时仍视为未填', async () => {
    render(
      <SubscribeButton
        route={route({ path: '/bilibili/user/video/:uid', subscribePath: '/k/bilibili/user/video/:uid' })}
      />,
    )

    fireEvent.click(screen.getByText('复制链接'))
    await screen.findByText('填写路径参数')
    fireEvent.change(screen.getByLabelText('uid'), { target: { value: '   ' } })

    expect(screen.getByText('复制').closest('button')!.disabled).toBe(true)
  })

  it('剪贴板写入失败时展示原因，不误报已复制', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'))

    render(<SubscribeButton route={route()} />)
    fireEvent.click(screen.getByText('复制链接'))

    expect(await screen.findByText('denied')).toBeDefined()
    expect(screen.queryByText('已复制')).toBeNull()
  })
})
