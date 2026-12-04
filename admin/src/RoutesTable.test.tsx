import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { RoutesTable } from './RoutesTable'
import type { RouteInfo } from './types'

const route = (over: Partial<RouteInfo> = {}): RouteInfo => ({
  name: 'bilibili/user-video',
  path: '/bilibili/user/video/:uid',
  subscribePath: '/k/bilibili/user/video/:uid',
  ttl: 1800,
  needSecrets: ['BILIBILI_COOKIE'],
  missingSecrets: [],
  needFixedIp: false,
  usingFixedIp: false,
  ...over,
})

// testing-library 在 vitest 里不会自动清理，手动清理避免用例间 DOM 残留
afterEach(cleanup)

describe('RoutesTable', () => {
  it('渲染名称/路径/TTL', () => {
    render(<RoutesTable routes={[route()]} />)
    expect(screen.getByText('bilibili/user-video')).toBeDefined()
    expect(screen.getByText('/bilibili/user/video/:uid')).toBeDefined()
    expect(screen.getByText('1800s')).toBeDefined()
  })

  it('凭证：已配置 / 缺失 / 无需 三种状态', () => {
    render(
      <RoutesTable
        routes={[
          route({ name: 'a/ok' }),
          route({ name: 'b/missing', missingSecrets: ['FOO', 'BAR'] }),
          route({ name: 'c/none', needSecrets: [], missingSecrets: [] }),
        ]}
       
      />,
    )
    // 只有 a/ok 同时满足「needSecrets 非空 + missingSecrets 为空」
    expect(screen.getAllByText('已配置')).toHaveLength(1)
    expect(screen.getByText('缺失 FOO, BAR')).toBeDefined()
    expect(screen.getByText('无需')).toBeDefined()
  })

  it('vars 为空时显示占位符', () => {
    render(<RoutesTable routes={[route()]} />)
    expect(screen.getByText('—')).toBeDefined()
  })

  it('vars 有值时序列化', () => {
    render(<RoutesTable routes={[route({ vars: { lang: 'zh' } })]} />)
    expect(screen.getByText('{"lang":"zh"}')).toBeDefined()
  })

  it('固定 IP 列：不需要时显示「否」', () => {
    render(<RoutesTable routes={[route({ needFixedIp: false })]} />)
    expect(screen.getByText('否')).toBeDefined()
  })

  it('固定 IP 列：需要且代理已配置 → 已启用', () => {
    render(<RoutesTable routes={[route({ needFixedIp: true, usingFixedIp: true })]} />)
    expect(screen.getByText('需要 · 已启用')).toBeDefined()
  })

  it('固定 IP 列：需要但代理未配置 → 明确提示（实际已降级）', () => {
    render(<RoutesTable routes={[route({ needFixedIp: true, usingFixedIp: false })]} />)
    expect(screen.getByText('需要 · 代理未配置')).toBeDefined()
  })

  it('空路由列表显示提示', () => {
    render(<RoutesTable routes={[]} />)
    expect(screen.getByText('registry 中暂无已装配路由。')).toBeDefined()
  })
})
