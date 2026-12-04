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

export interface UpstreamInit extends RequestInit {
  timeoutMs?: number
  retries?: number
}

export type UpstreamFetch = (input: string | URL, init?: UpstreamInit) => Promise<Response>
/** 平台适配器产出；业务代码（core/routes）只通过它触达运行时能力 */
export interface RuntimeEnv {
  secrets: Record<string, string | undefined>
  /** 缓存（host 实现：内存 + 磁盘文件） */
  cache: CacheLike | null
  waitUntil(promise: Promise<unknown>): void
  /**
   * 固定 IP 出口。配置了正向代理时，所有上游请求经它出网；
   * 为 null 时使用平台默认出口。插件无感知，照常调 `ctx.fetch`。
   */
  upstream: UpstreamFetch | null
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
  /**
   * 声明需要固定出口 IP（反爬按 IP 封禁的站点）。
   * 为 true 时优先使用 `RuntimeEnv.upstream`（正向代理）；
   * 未配置代理时**静默降级**为平台默认出口并记一条 warn 日志，不阻塞请求。
   */
  needFixedIp?: boolean
  load(ctx: RouteContext): Promise<FeedData>
}
