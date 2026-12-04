import type { RouteInfo } from './types'
import { SubscribeButton } from './SubscribeButton'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

/** 代码片段：路由名/路径这类等宽内容 */
function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">{children}</code>
}

function SecretsCell({ route }: { route: RouteInfo }) {
  if (route.missingSecrets.length > 0) {
    return <Badge variant="destructive">缺失 {route.missingSecrets.join(', ')}</Badge>
  }
  if (route.needSecrets.length > 0) return <Badge>已配置</Badge>
  return <Badge variant="secondary">无需</Badge>
}

function FixedIpCell({ route }: { route: RouteInfo }) {
  if (!route.needFixedIp) return <Badge variant="secondary">否</Badge>
  // 声明了需要固定 IP，但代理未配置 → 实际已降级为默认出口
  return route.usingFixedIp ? (
    <Badge>需要 · 已启用</Badge>
  ) : (
    <Badge variant="destructive">需要 · 代理未配置</Badge>
  )
}

export function RoutesTable({ routes }: { routes: RouteInfo[] }) {
  if (routes.length === 0) {
    return <p className="text-sm text-muted-foreground">registry 中暂无已装配路由。</p>
  }

  return (
    <Card className="overflow-hidden py-0">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>名称</TableHead>
            <TableHead>路径</TableHead>
            <TableHead>TTL</TableHead>
            <TableHead>凭证</TableHead>
            <TableHead>固定 IP</TableHead>
            <TableHead>vars</TableHead>
            <TableHead>订阅</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {routes.map((route) => (
            <TableRow key={route.name}>
              <TableCell>
                <Code>{route.name}</Code>
              </TableCell>
              <TableCell>
                <Code>{route.path}</Code>
              </TableCell>
              <TableCell className="text-muted-foreground tabular-nums">{route.ttl}s</TableCell>
              <TableCell>
                <SecretsCell route={route} />
              </TableCell>
              <TableCell>
                <FixedIpCell route={route} />
              </TableCell>
              <TableCell className="text-xs text-muted-foreground">
                <span className="font-mono">{route.vars ? JSON.stringify(route.vars) : '—'}</span>
              </TableCell>
              <TableCell>
                <SubscribeButton route={route} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  )
}
