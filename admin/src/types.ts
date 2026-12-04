/** `GET /api/routes` 的响应形状（与 src/app.ts 的 handler 一一对应） */
export interface RouteInfo {
  name: string
  path: string
  ttl: number
  needSecrets: string[]
  missingSecrets: string[]
  /** 插件是否声明需要固定出口 IP */
  needFixedIp: boolean
  /** 实际是否经代理出网（needFixedIp && 代理已配置） */
  usingFixedIp: boolean
  /**
   * 订阅路径模板（已包含 ACCESS_KEY 前缀，如 `/k/bilibili/user/video/:uid`）。
   * 客户端拼上 `location.origin` 并替换 `:param` 即可得到订阅链接。
   */
  subscribePath: string
  vars?: Record<string, string>
}

export interface SystemInfo {
  /** 是否配置了固定 IP 代理 */
  proxy: boolean
}

export interface RoutesResponse {
  routes: RouteInfo[]
  system: SystemInfo
}

export const ROUTES_API_PATH = '/api/routes'

/** `GET /api/proxy-check` 的响应形状 */
export interface ProxyProbeResult {
  configured: boolean
  ok: boolean
  ip?: string
  ms?: number
  error?: string
}

export const PROXY_PROBE_PATH = '/api/proxy-check'

/** `GET /api/bili/user?uid=<mid>` 的响应形状 */
export type BiliUserLookup =
  | { ok: true; uid: string; name: string; face?: string; follower?: number; archiveCount?: number }
  | { ok: false; error: string; code?: number }

export const BILI_USER_API_PATH = '/api/bili/user'
