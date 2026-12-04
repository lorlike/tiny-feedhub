import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SubscribeButton, buildSubscribeUrl, extractUid, paramNames } from './SubscribeButton'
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

const paramRoute = (over: Partial<RouteInfo> = {}): RouteInfo =>
  route({
    name: 'bilibili/user-video',
    path: '/bilibili/user/video/:uid',
    subscribePath: '/k/bilibili/user/video/:uid',
    ...over,
  })

const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined)
const readText = vi.fn<() => Promise<string>>(async () => '')

beforeEach(() => {
  writeText.mockClear()
  readText.mockReset()
  readText.mockResolvedValue('')
  Object.defineProperty(navigator, 'clipboard', { value: { writeText, readText }, configurable: true })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('paramNames / buildSubscribeUrl / extractUid', () => {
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

  it('extractUid 从空间链接/纯数字里取 mid', () => {
    expect(
      extractUid('https://space.bilibili.com/3546765536004490?spm_id_from=333.1387.follow.user_card.click'),
    ).toBe('3546765536004490')
    expect(extractUid('https://space.bilibili.com/206214')).toBe('206214')
    expect(extractUid('https://www.bilibili.com/space/206214?x=1')).toBe('206214')
    expect(extractUid('  206214\n')).toBe('206214')
    // 无关内容不瞎猜
    expect(extractUid('https://example.com/abc')).toBeNull()
    expect(extractUid('uid: 206214')).toBeNull()
    expect(extractUid('')).toBeNull()
  })
})

describe('SubscribeButton', () => {
  it('无参数时一键复制完整订阅链接', async () => {
    render(<SubscribeButton route={route()} />)

    fireEvent.click(screen.getByText('复制链接'))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('http://localhost:3000/k/hackernews/best'))
    expect(await screen.findByText('已复制')).toBeDefined()
  })

  it('有路径参数时弹出表单，填全之前不能复制', async () => {
    render(<SubscribeButton route={paramRoute()} />)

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
    render(<SubscribeButton route={paramRoute()} />)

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

  it('从剪贴板识别 b 站空间链接，自动填入 uid 并给出提示', async () => {
    readText.mockResolvedValue(
      'https://space.bilibili.com/3546765536004490?spm_id_from=333.1387.follow.user_card.click',
    )

    render(<SubscribeButton route={paramRoute()} />)
    fireEvent.click(screen.getByText('复制链接'))

    expect(await screen.findByDisplayValue('3546765536004490')).toBeDefined()
    expect(screen.getByText('已从剪贴板识别')).toBeDefined()
    // 自动填全 → 复制按钮直接可用
    expect(screen.getByText('复制').closest('button')!.disabled).toBe(false)
  })

  it('剪贴板里是纯数字也能识别', async () => {
    readText.mockResolvedValue('  206214\n')

    render(<SubscribeButton route={paramRoute()} />)
    fireEvent.click(screen.getByText('复制链接'))

    expect(await screen.findByDisplayValue('206214')).toBeDefined()
  })

  it('剪贴板没权限或内容无关时保持空白，不报错', async () => {
    readText.mockRejectedValue(new Error('NotAllowedError'))

    render(<SubscribeButton route={paramRoute()} />)
    fireEvent.click(screen.getByText('复制链接'))

    await screen.findByText('填写路径参数')
    const input = screen.getByLabelText('uid') as HTMLInputElement
    expect(input.value).toBe('')
    expect(screen.queryByText(/NotAllowedError/)).toBeNull()
    expect(screen.queryByText('已从剪贴板识别')).toBeNull()
  })

  it('关闭弹窗后清空输入，重新打开不会串上一次的值', async () => {
    readText.mockResolvedValue('https://space.bilibili.com/111111')
    render(<SubscribeButton route={paramRoute()} />)

    fireEvent.click(screen.getByText('复制链接'))
    await screen.findByDisplayValue('111111')
    fireEvent.change(screen.getByLabelText('uid'), { target: { value: '222222' } })
    fireEvent.click(screen.getByText('取消'))

    // 关闭后换了剪贴板内容：重新打开应为新的识别结果，而不是旧输入
    readText.mockReset()
    readText.mockResolvedValue('https://space.bilibili.com/333333')
    fireEvent.click(screen.getByText('复制链接'))

    expect(await screen.findByDisplayValue('333333')).toBeDefined()
    expect(screen.queryByDisplayValue('222222')).toBeNull()
  })

  it('复制成功后关闭弹窗同样清空输入', async () => {
    readText.mockResolvedValue('https://space.bilibili.com/444444')
    render(<SubscribeButton route={paramRoute()} />)

    fireEvent.click(screen.getByText('复制链接'))
    await screen.findByDisplayValue('444444')
    fireEvent.click(screen.getByText('复制'))

    await waitFor(() => expect(writeText).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText('填写路径参数')).toBeNull())

    // 剪贴板换成空内容后重开：输入框为空（说明上次的值已被清掉）
    readText.mockReset()
    readText.mockResolvedValue('')
    fireEvent.click(screen.getByRole('button', { name: /已复制|复制链接/ }))

    await screen.findByText('填写路径参数')
    expect((screen.getByLabelText('uid') as HTMLInputElement).value).toBe('')
  })

  it('点击「校验 ID」拉取用户名与粉丝数', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ ok: true, uid: '206214', name: '灵茶山艾府', follower: 234124 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    render(<SubscribeButton route={paramRoute()} />)
    fireEvent.click(screen.getByText('复制链接'))
    fireEvent.change(await screen.findByLabelText('uid'), { target: { value: '206214' } })
    fireEvent.click(screen.getByText('校验 ID'))

    expect(await screen.findByText(/灵茶山艾府/)).toBeDefined()
    expect(screen.getByText(/23\.4 万粉丝/)).toBeDefined()
    expect(fetchMock).toHaveBeenCalledWith('/api/bili/user?uid=206214')
  })

  it('ID 不存在时展示后端给的原因', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: false, error: '该 ID 不存在' })))

    render(<SubscribeButton route={paramRoute()} />)
    fireEvent.click(screen.getByText('复制链接'))
    fireEvent.change(await screen.findByLabelText('uid'), { target: { value: '999999999999' } })
    fireEvent.click(screen.getByText('校验 ID'))

    expect(await screen.findByText('该 ID 不存在')).toBeDefined()
  })

  it('校验中按钮禁用，改输入会清掉上一次结果', async () => {
    let resolve: (value: Response) => void = () => undefined
    const pending = new Promise<Response>((done) => {
      resolve = done
    })
    vi.stubGlobal('fetch', vi.fn(() => pending))

    render(<SubscribeButton route={paramRoute()} />)
    fireEvent.click(screen.getByText('复制链接'))
    const input = await screen.findByLabelText('uid')
    fireEvent.change(input, { target: { value: '206214' } })
    fireEvent.click(screen.getByText('校验 ID'))

    const loading = await screen.findByText('校验中…')
    expect(loading.closest('button')!.disabled).toBe(true)

    resolve(Response.json({ ok: true, uid: '206214', name: '灵茶山艾府' }))
    await screen.findByText(/灵茶山艾府/)

    // 改了 uid，旧的校验结果不再适用
    fireEvent.change(input, { target: { value: '206215' } })
    expect(screen.queryByText(/灵茶山艾府/)).toBeNull()
  })
})
