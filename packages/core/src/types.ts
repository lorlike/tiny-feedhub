import type { CheerioAPI } from 'cheerio'

export interface LogFields {
  [key: string]: unknown
}

export interface Logger {
  info(fields: LogFields): void
  warn(fields: LogFields): void
  error(fields: LogFields): void
}

export interface FeedItem {
  title: string
  link: string
  guid?: string
  pubDate?: Date
  /** HTML 片段，序列化时统一 CDATA 包裹 */
  description?: string
  author?: string
}

export interface FeedData {
  title: string
  link: string
  description?: string
  items: FeedItem[]
}

export interface CacheLike {
  get(key: string): Promise<Response | undefined>
  put(key: string, res: Response): Promise<void>
}

export interface KVLike {
  get(key: string): Promise<string | null>
  put(key: string, value: string, ttlSeconds: number): Promise<void>
}

export interface RenderOptions {
  /** 以 Cookie 注入浏览器上下文（按渲染目标域名生效），用于需要登录态/设备信任链的站点 */
  cookies?: string
}

export interface Renderer {
  /** 驱动标识（如 'cf-browser-rest' / 'browserless'），供管理页与日志展示 */
  readonly kind: string
  render(url: string, opts?: RenderOptions): Promise<string>
}

export interface UpstreamInit extends RequestInit {
  timeoutMs?: number
  retries?: number
}

export type UpstreamFetch = (input: string | URL, init?: UpstreamInit) => Promise<Response>

/** 平台适配器产出；业务代码（core/routes）只通过它触达运行时能力 */
export interface RuntimeEnv {
  secrets: Record<string, string | undefined>
  /** L1 缓存：Workers = Cache API，Vercel = 进程内 Map */
  cache: CacheLike | null
  /** L2 缓存：Workers = KV binding，Vercel = null */
  kv: KVLike | null
  waitUntil(promise: Promise<unknown>): void
  renderer: Renderer | null
}

export interface RouteConfig {
  /** 覆盖缓存时长（秒） */
  ttl?: number
  /** 静态参数：同一插件多实例挂载时注入 */
  vars?: Record<string, string>
}

export interface RouteContext {
  params: Record<string, string>
  query: URLSearchParams
  cfg: RouteConfig
  env: RuntimeEnv
  fetch: UpstreamFetch
  parseHtml(res: Response): Promise<CheerioAPI>
  renderPage?(url: string, opts?: RenderOptions): Promise<string>
  log: Logger
}

export interface RoutePlugin {
  /** 缓存 key 前缀，如 'bilibili/user-video' */
  name: string
  /** Hono 风格路径模板，如 '/bilibili/user/video/:uid' */
  path: string
  /** 插件默认缓存秒数，被装配时的 RouteConfig.ttl 覆盖 */
  ttl?: number
  /** 声明所需 Secrets，装配后校验缺失并告警 */
  needSecrets?: string[]
  /** 声明需要渲染后端 */
  needRender?: boolean
  load(ctx: RouteContext): Promise<FeedData>
}
