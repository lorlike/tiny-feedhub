import { UpstreamError, type UpstreamFetch, type UpstreamInit } from '@tiny-feedhub/core'

export interface ProxyConfig {
  /** 自建转发服务基址，如 https://proxy.example.com */
  endpoint: string
  /** 可选鉴权 token，以 Authorization: Bearer 传递 */
  token?: string
}

/**
 * 固定 IP 出口：把请求转发到自建服务（跑在 IP 干净的机器上）。
 *
 * 为什么不用 undici 的 ProxyAgent：Cloudflare Workers 的 fetch 不支持自定义
 * dispatcher，无法走标准正向代理。改为「把目标 URL 塞进 body」的反向代理形态，
 * 所有 runtime（Workers / Node / Deno）都能用。
 *
 * 协议：
 *   POST {endpoint}/fetch
 *   headers: { authorization?: Bearer <token>, content-type: application/json }
 *   body: { url, method, headers, body? }
 * 响应：原样透传上游的 status / content-type / body。
 */
export function createProxyFetch(config: ProxyConfig): UpstreamFetch {
  const endpoint = config.endpoint.replace(/\/+$/, '')
  const target = `${endpoint}/fetch`

  return async (input: string | URL, init: UpstreamInit = {}): Promise<Response> => {
    const headers: Record<string, string> = {}
    new Headers(init.headers ?? undefined).forEach((value, key) => {
      // 代理会自己生成 host
      if (key !== 'host') headers[key] = value
    })

    const payload = {
      url: String(input),
      method: init.method ?? 'GET',
      headers,
      ...(init.body === undefined || init.body === null ? {} : { body: String(init.body) }),
    }

    try {
      return await fetch(target, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(config.token === undefined ? {} : { authorization: `Bearer ${config.token}` }),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
      })
    } catch (error) {
      throw new UpstreamError(`fixed-ip proxy failed for ${input}: ${String(error)}`)
    }
  }
}

/** 从环境变量构造；未配置 `PROXY_ENDPOINT` 时返回 null（走平台默认出口） */
export function createProxyUpstream(env: Record<string, string | undefined>): UpstreamFetch | null {
  const endpoint = env.PROXY_ENDPOINT?.trim()
  if (endpoint === undefined || endpoint === '') return null
  return createProxyFetch({ endpoint, token: env.PROXY_TOKEN?.trim() || undefined })
}
