import { UpstreamError, type RenderOptions, type Renderer } from '@tiny-feedhub/core'
import { renderOptionsToPayload, sleep } from './shared'

const MAX_ATTEMPTS = 3

export interface BrowserlessConfig {
  /** 服务基址，如 'https://browserless.example.com' 或 'http://192.168.1.10:3000'（不带 /content） */
  endpoint: string
  /** 可选：Browserless 的 TOKEN（以 ?token= 传递；未鉴权的自建实例留空） */
  token?: string
}

/**
 * Browserless 兼容驱动：适配自建 Playwright/Puppeteer Docker 服务
 * （ghcr.io/browserless/chromium 等）的标准 POST /content 契约：
 * 请求体 { url, waitForTimeout, cookies }，响应为渲染后的 HTML/JSON 文本。
 * 同时也适用于一切实现相同契约的自建包装服务。
 */
export function browserlessRenderer(config: BrowserlessConfig): Renderer {
  const base = config.endpoint.replace(/\/+$/, '')
  const target = config.token ? `${base}/content?token=${encodeURIComponent(config.token)}` : `${base}/content`

  return {
    kind: 'browserless',
    async render(url: string, opts?: RenderOptions): Promise<string> {
      const payload = renderOptionsToPayload(opts, url)

      let lastError: Error = new UpstreamError('browserless render failed')
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        let res: Response
        try {
          res = await fetch(target, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
        } catch (error) {
          lastError = new UpstreamError(`browserless fetch failed: ${String(error)}`)
          if (attempt === MAX_ATTEMPTS) throw lastError
          await sleep(2000 * attempt)
          continue
        }

        if (!res.ok) {
          const retryable = res.status === 429 || res.status >= 500
          lastError = new UpstreamError(`browserless returned ${res.status}`)
          if (!retryable || attempt === MAX_ATTEMPTS) throw lastError
          await sleep(2000 * attempt)
          continue
        }

        const text = await res.text()
        if (text === '') {
          throw new UpstreamError('browserless returned empty content')
        }
        return text
      }
      throw lastError
    },
  }
}
