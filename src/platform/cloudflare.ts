import type { CacheLike, KVLike, RuntimeEnv } from '@tiny-feedhub/core'
import { createRenderer } from '../browser'

export interface CloudflareBindings {
  CACHE?: KVNamespace
  ACCESS_KEY?: string
  /** 渲染器配置（见 src/browser）：RENDERER_ENDPOINT（自建）或 RENDERER_ACCOUNT_ID + RENDERER_API_TOKEN（CF） */
  RENDERER_ENDPOINT?: string
  RENDERER_TOKEN?: string
  RENDERER_ACCOUNT_ID?: string
  RENDERER_API_TOKEN?: string
  RENDERER_DRIVER?: string
  [key: string]: unknown
}

export interface WaitUntilHost {
  waitUntil(promise: Promise<unknown>): void
}

export function cloudflareRuntimeEnv(bindings: CloudflareBindings, host: WaitUntilHost): RuntimeEnv {
  return {
    secrets: bindings as Record<string, string | undefined>,
    cache: cacheApiLike(),
    kv: bindings.CACHE === undefined ? null : kvLike(bindings.CACHE),
    waitUntil: (promise) => host.waitUntil(promise.catch(() => {})),
    renderer: createRenderer(bindings as Record<string, string | undefined>),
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
