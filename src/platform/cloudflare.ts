import type { CacheLike, RuntimeEnv } from '@tiny-feedhub/core'
import { createProxyUpstream } from '../proxy/upstream'

/** Workers 绑定（wrangler.toml 的 [vars] 与 secret 都注入到 env） */
export interface CloudflareBindings {
  /** wrangler.toml [assets] 的 binding：静态资产（public/ 目录） */
  ASSETS?: { fetch: (request: Request) => Promise<Response> }
  ACCESS_KEY?: string
  BILIBILI_COOKIE?: string
  ZHIHU_COOKIE?: string
  /** 固定 IP 代理端点（自建转发服务，见 docs/fixed-ip-proxy.md） */
  PROXY_ENDPOINT?: string
  PROXY_TOKEN?: string
  [key: string]: unknown
}

export interface WaitUntilHost {
  waitUntil(promise: Promise<unknown>): void
}

export function cloudflareRuntimeEnv(bindings: CloudflareBindings, host: WaitUntilHost): RuntimeEnv {
  const env = bindings as Record<string, string | undefined>
  return {
    secrets: env,
    cache: cacheApiLike(),
    waitUntil: (promise) => host.waitUntil(promise.catch(() => {})),
    upstream: createProxyUpstream(env),
  }
}

/**
 * Cloudflare Cache API 适配。
 *
 * 只在单个数据中心有效（跨机房各自回源），但免费且无配额压力——
 * 这是不用 KV 的前提（KV 写入 1000/天 是紧约束）。
 */
function cacheApiLike(): CacheLike {
  const store = caches.default
  return {
    get: (key) => store.match(new Request(key)),
    put: (key, response) => store.put(new Request(key), response),
  }
}
