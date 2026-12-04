import { UPSTREAM_RETRIES, UPSTREAM_TIMEOUT_MS } from './constants'
import { UpstreamError } from './errors'
import type { UpstreamFetch, UpstreamInit } from './types'

export interface UpstreamDefaults {
  headers?: Record<string, string>
  timeoutMs?: number
  retries?: number
}

/** fetch 封装：默认 UA / 每站点头、超时、网络错误与 5xx 重试 */
export function createUpstreamFetch(defaults: UpstreamDefaults = {}): UpstreamFetch {
  return async (input, init = {}) => {
    const timeoutMs = init.timeoutMs ?? defaults.timeoutMs ?? UPSTREAM_TIMEOUT_MS
    const retries = Math.max(0, init.retries ?? defaults.retries ?? UPSTREAM_RETRIES)

    const headers: Record<string, string> = { ...defaults.headers }
    new Headers(init.headers ?? undefined).forEach((value, key) => {
      headers[key] = value
    })

    let lastError: unknown
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const response = await fetch(input, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) })
        if (response.status >= 500 && attempt < retries) {
          lastError = new UpstreamError(`upstream ${response.status} for ${input}`)
          continue
        }
        return response
      } catch (error) {
        lastError = error
        if (attempt >= retries) break
      }
    }

    if (lastError instanceof UpstreamError) throw lastError
    throw new UpstreamError(`upstream failed for ${input}: ${String(lastError)}`)
  }
}
