import { RoutesTable } from './RoutesTable'
import { useRoutes } from './use-routes'
import { useProxyProbe } from './use-proxy-probe'
import type { ProxyProbeResult } from './types'

function ProbeOutput({ result }: { result: ProxyProbeResult }) {
  if (result.ok) {
    return (
      <span className="ok">
        通 · 出口 IP <code>{result.ip}</code>
        {result.ms !== undefined && <span className="muted"> · {result.ms}ms</span>}
      </span>
    )
  }

  // 403 通常是转发服务的 ALLOW_HOSTS 没放行探活目标，不是代理故障
  const whitelist = result.error?.includes('白名单未放行') === true
  return (
    <span className="bad">
      {result.configured ? (whitelist ? '被白名单拦截' : '不通') : '未配置'}
      {result.error !== undefined && <span className="muted"> · {result.error}</span>}
      {whitelist && (
        <span className="muted">
          {' '}
          · 在转发服务的 ALLOW_HOSTS 里加上 icanhazip.com（或 ifconfig.me）后重试
        </span>
      )}
    </span>
  )
}

export function App() {
  const { state, reload } = useRoutes()
  const probe = useProxyProbe()

  return (
    <main>
      <h1>tiny-feedhub 路由管理</h1>
      <p className="sub">
        已装配路由来自 <code>src/routes/index.ts</code>（registry），本页实时读取，无独立配置源。
      </p>

      {state.kind === 'loading' && <p className="status">加载中…</p>}

      {state.kind === 'error' && (
        <>
          <p className="err">{state.message}</p>
          <button onClick={() => void reload()}>重试</button>
        </>
      )}

      {state.kind === 'ready' && (
        <>
          <p className="status">
            代理：<b>{state.data.system.proxy ? '已配置' : '未配置（默认出口）'}</b>
            {state.data.system.proxy && (
              <button
                className="refresh"
                disabled={probe.state.kind === 'running'}
                onClick={() => void probe.probe()}
              >
                {probe.state.kind === 'running' ? '测试中…' : '测试连通性'}
              </button>
            )}
            　·　路由数：<b>{state.data.routes.length}</b>
            <button className="refresh" onClick={() => void reload()}>
              刷新
            </button>
          </p>

          {probe.state.kind === 'done' && (
            <p className="status">
              <ProbeOutput result={probe.state.result} />
            </p>
          )}

          <RoutesTable routes={state.data.routes} />
        </>
      )}
    </main>
  )
}
