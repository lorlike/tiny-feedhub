import type { RouteInfo } from './types'

/** 单值着色：ok / bad / muted */
function Tag({ tone, children }: { tone: 'ok' | 'bad' | 'muted'; children: React.ReactNode }) {
  return <span className={tone}>{children}</span>
}

function SecretsCell({ route }: { route: RouteInfo }) {
  if (route.missingSecrets.length > 0) {
    return <Tag tone="bad">缺失 {route.missingSecrets.join(', ')}</Tag>
  }
  if (route.needSecrets.length > 0) return <Tag tone="ok">已配置</Tag>
  return <Tag tone="muted">无需</Tag>
}

function FixedIpCell({ route }: { route: RouteInfo }) {
  if (!route.needFixedIp) return <Tag tone="muted">否</Tag>
  // 声明了需要固定 IP，但代理未配置 → 实际已降级为默认出口
  return route.usingFixedIp ? <Tag tone="ok">需要 · 已启用</Tag> : <Tag tone="bad">需要 · 代理未配置</Tag>
}

export function RoutesTable({ routes }: { routes: RouteInfo[] }) {
  if (routes.length === 0) {
    return <p className="muted">registry 中暂无已装配路由。</p>
  }

  return (
    <table>
      <thead>
        <tr>
          <th>名称</th>
          <th>路径</th>
          <th>TTL</th>
          <th>凭证</th>
          <th>固定 IP</th>
          <th>vars</th>
        </tr>
      </thead>
      <tbody>
        {routes.map((route) => (
          <tr key={route.name}>
            <td>
              <code>{route.name}</code>
            </td>
            <td>
              <code>{route.path}</code>
            </td>
            <td>{route.ttl}s</td>
            <td>
              <SecretsCell route={route} />
            </td>
            <td>
              <FixedIpCell route={route} />
            </td>
            <td className="muted">{route.vars ? JSON.stringify(route.vars) : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
