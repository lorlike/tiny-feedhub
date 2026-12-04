import type { Logger, RouteConfig, RoutePlugin, RuntimeEnv } from '@tiny-feedhub/core'
import type { CachePayload } from './feed/cache'

/**
 * 一次请求命中的路由信息
 */
export interface RouteInfo {
  plugin: RoutePlugin
  cfg: RouteConfig
  params: Record<string, string>
}

/**
 * Hono 的请求上下文变量表。
 *
 * 中间件链按顺序填充这些值，后面的环节只读不写：
 *   env → route → (cacheKey, ttl) → payload | payloadError
 */
export interface AppEnv {
  Variables: {
    /** 平台能力适配（由入口注入） */
    env: RuntimeEnv
    /** 带路由名的结构化 logger */
    log: Logger
    /** 命中的插件与路径参数（resolve 中间件写入） */
    route: RouteInfo
    /** 缓存 key（prepare 中间件写入） */
    cacheKey: string
    /** 本次请求生效的 TTL 秒数（prepare 中间件写入） */
    ttl: number
    /** 回源成功产出的缓存条目（handler 写入，cache 中间件消费） */
    payload: CachePayload
    /**
     * 回源失败时 handler 记录的错误（handler 写入，cache 中间件消费）。
     * 不用 `c.error`：Hono 的 onError 触发后中间件已无法补充结构化日志；
     * 这里先记日志再原样抛出，让阅读器自行处理错误。
     */
    payloadError: unknown
  }
}
