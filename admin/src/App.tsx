import { RoutesTable } from './RoutesTable'
import { useRoutes } from './use-routes'
import { useProxyProbe } from './use-proxy-probe'
import type { ProxyProbeResult } from './types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

function ProbeOutput({ result }: { result: ProxyProbeResult }) {
  if (result.ok) {
    return (
      <span className="text-primary">
        通 · 出口 IP <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{result.ip}</code>
        {result.ms !== undefined && <span className="text-muted-foreground"> · {result.ms}ms</span>}
      </span>
    )
  }

  // 403 通常是转发服务的 ALLOW_HOSTS 没放行探活目标，不是代理故障
  const whitelist = result.error?.includes('白名单未放行') === true
  return (
    <span className="text-destructive">
      {result.configured ? (whitelist ? '被白名单拦截' : '不通') : '未配置'}
      {result.error !== undefined && <span className="text-muted-foreground"> · {result.error}</span>}
      {whitelist && (
        <span className="text-muted-foreground">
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
    <main className="mx-auto w-full max-w-5xl px-6 py-8 text-sm">
      <header className="mb-6 space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">tiny-feedhub 路由管理</h1>
        <p className="text-xs text-muted-foreground">
          已装配路由来自 <code className="rounded bg-muted px-1.5 py-0.5 font-mono">src/routes/index.ts</code>
          （registry），本页实时读取，无独立配置源。
        </p>
      </header>

      {state.kind === 'loading' && <p className="text-sm text-muted-foreground">加载中…</p>}

      {state.kind === 'error' && (
        <Alert variant="destructive" className="mb-4">
          <AlertTitle>加载失败</AlertTitle>
          <AlertDescription>
            <div className="flex flex-wrap items-center gap-3">
              <span>{state.message}</span>
              <Button size="sm" variant="outline" onClick={() => void reload()}>
                重试
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {state.kind === 'ready' && (
        <>
          <Card className="mb-4 gap-0 py-0">
            <CardContent className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-muted-foreground">
              代理：<strong className="font-semibold text-primary">{state.data.system.proxy ? '已配置' : '未配置（默认出口）'}</strong>
              {state.data.system.proxy && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={probe.state.kind === 'running'}
                  onClick={() => void probe.probe()}
                >
                  {probe.state.kind === 'running' ? '测试中…' : '测试连通性'}
                </Button>
              )}
              <span className="text-border">|</span>
              路由数：<strong className="font-semibold text-primary">{state.data.routes.length}</strong>
              <Button size="sm" variant="outline" onClick={() => void reload()}>
                刷新
              </Button>
            </CardContent>
          </Card>

          {probe.state.kind === 'done' && (
            <p className="mb-4">
              <ProbeOutput result={probe.state.result} />
            </p>
          )}

          <RoutesTable routes={state.data.routes} />
        </>
      )}
    </main>
  )
}
