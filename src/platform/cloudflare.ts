import type { CacheLike, KVLike, RuntimeEnv } from '@tiny-feedhub/core'
import { cfBrowserRestRenderer } from './cf-browser-rest'

export interface CloudflareBindings {
  CACHE?: KVNamespace
  ACCESS_KEY?: string
  /** Browser Rendering REST 渲染器（可选）：两者都配置时启用 */
  RENDERER_ACCOUNT_ID?: string
  RENDERER_API_TOKEN?: string
  [key: string]: unknown
}

export interface WaitUntilHost {
  waitUntil(promise: Promise<unknown>): void
}

export function cloudflareRuntimeEnv(bindings: CloudflareBindings, host: WaitUntilHost): RuntimeEnv {
  const renderer =
    bindings.RENDERER_ACCOUNT_ID !== undefined && bindings.RENDERER_API_TOKEN !== undefined
      ? cfBrowserRestRenderer(bindings.RENDERER_ACCOUNT_ID, bindings.RENDERER_API_TOKEN)
      : null
  return {
    secrets: bindings as Record<string, string | undefined>,
    cache: cacheApiLike(),
    kv: bindings.CACHE === undefined ? null : kvLike(bindings.CACHE),
    waitUntil: (promise) => host.waitUntil(promise.catch(() => {})),
    renderer,
  }
}

function kvLike(namespace: KVNamespace): KVLike {
  return {
    get: (key) => namespace.get(key),
    put: (key, value, ttlSeconds) =>
      namespace.put(key, value, { expirationTtl: Math.max(60, Math.ceil(ttlSeconds)) }),
  }
}

function cacheApiLike(): CacheLike {
  const store = caches.default
  return {
    get: (key) => store.match(new Request(key)),
    put: (key, response) => store.put(new Request(key), response),
  }
}
