import type { UpstreamFetch } from '@tiny-feedhub/core'

/**
 * 探活目标：返回调用方出口 IP 的极简纯文本服务。
 * 多个备选——单个挂了不至于让「检测代理」整功能失效。
 */
const IP_ECHO_URLS = ['https://icanhazip.com', 'https://ifconfig.me/ip']
const PROBE_TIMEOUT_MS = 8000

export interface ProxyProbeResult {
  /** 是否配置了代理 */
  configured: boolean
  /** 探活是否成功 */
  ok: boolean
  /** 出口 IP（探活成功时） */
  ip?: string
  /** 耗时（毫秒） */
  ms?: number
  /** 失败原因 */
  error?: string
}

const IPV4_OR_IPV6 = /^[0-9a-fA-F.:]+$/

function extractIp(text: string): string | null {
  const trimmed = text.trim()
  // 纯文本端点直接返回 IP；避免把 HTML 错误页当成 IP
  return IPV4_OR_IPV6.test(trimmed) ? trimmed : null
}

/**
 * 经代理请求一次 ip-echo 服务，验证代理真的能出网并返回出口 IP。
 *
 * 注意：只探 HTTP 通路，不验证目标站点是否接受该 IP——
 * 后者取决于具体站点，需要按路由单独测。
 */
export async function probeProxy(upstream: UpstreamFetch | null): Promise<ProxyProbeResult> {
  if (upstream === null) {
    return { configured: false, ok: false, error: 'PROXY_ENDPOINT 未配置' }
  }

  const startedAt = Date.now()
  const errors: string[] = []

  for (const url of IP_ECHO_URLS) {
    const host = new URL(url).hostname
    try {
      const res = await upstream(url, { timeoutMs: PROBE_TIMEOUT_MS, retries: 0 })
      if (!res.ok) {
        // 转发服务的 body 里有具体原因（如白名单拒绝），带上便于排查
        const detail = await res.text().catch(() => '')
        const reason = detail.trim() === '' ? '' : ` ${detail.trim().slice(0, 120)}`
        errors.push(res.status === 403 ? `${host}: 白名单未放行${reason}` : `${host}: HTTP ${res.status}${reason}`)
        continue
      }

      const ip = extractIp(await res.text())
      if (ip === null) {
        errors.push(`${host}: 返回内容不是 IP`)
        continue
      }
      return { configured: true, ok: true, ip, ms: Date.now() - startedAt }
    } catch (error) {
      errors.push(`${host}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  return {
    configured: true,
    ok: false,
    ms: Date.now() - startedAt,
    error: errors.join('; '),
  }
}
