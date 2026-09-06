import type { CacheLike, RuntimeEnv } from '@tiny-feedhub/core'
import { createRenderer } from '../browser'

interface MemoryEntry {
  raw: string
  expireAt: number
}

const memory = new Map<string, MemoryEntry>()
const MEMORY_TTL_MS = 10 * 60 * 1000

/**
 * Vercel Edge：无 KV binding、无 Cache API。
 * L1 用实例内存 Map（isolate 生命周期内有效），L2 为 null（可选 Upstash，后续接入）。
 * 渲染器与 Cloudflare 平台共用同一工厂（自建 Browserless / CF REST 均为纯 HTTP，Edge 可用）。
 */
export function vercelRuntimeEnv(): RuntimeEnv {
  const proc = (globalThis as { process?: { env: Record<string, string | undefined> } }).process
  return {
    secrets: proc?.env ?? {},
    cache: memoryCacheLike(),
    kv: null,
    waitUntil: (promise) => {
      promise.catch(() => {})
    },
    renderer: createRenderer(proc?.env ?? {}),
  }
}

function memoryCacheLike(): CacheLike {
  return {
    async get(key) {
      const entry = memory.get(key)
      if (entry === undefined) return undefined
      if (entry.expireAt <= Date.now()) {
        memory.delete(key)
        return undefined
      }
      return new Response(entry.raw, { headers: { 'content-type': 'application/json' } })
    },
    async put(key, response) {
      memory.set(key, { raw: await response.text(), expireAt: Date.now() + MEMORY_TTL_MS })
    },
  }
}
