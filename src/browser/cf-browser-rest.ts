import { UpstreamError, type RenderOptions, type Renderer } from '@tiny-feedhub/core'
import { renderOptionsToPayload, sleep } from './shared'

const MAX_ATTEMPTS = 3

interface CfRenderResponse {
  success?: boolean
  errors?: Array<{ code: number; message: string }>
  result?: string
}

export interface CfBrowserRestConfig {
  accountId: string
  apiToken: string
}

/**
 * Cloudflare Browser Rendering REST 驱动（免费计划可用）：
 * 真 Chrome 渲染目标页并返回最终 HTML/JSON 文本，可注入 Cookie。
 * 免费层限流较紧（code 2001），带重试。
 */
export function cfBrowserRestRenderer(config: CfBrowserRestConfig): Renderer {
  return {
    kind: 'cf-browser-rest',
    async render(url: string, opts?: RenderOptions): Promise<string> {
      const payload = renderOptionsToPayload(opts, url)

      let lastError: Error = new UpstreamError('browser-rendering failed')
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        let res: Response
        try {
          res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${config.accountId}/browser-rendering/content`, {
            method: 'POST',
            headers: { authorization: `Bearer ${config.apiToken}`, 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
        } catch (error) {
          lastError = new UpstreamError(`browser-rendering fetch failed: ${String(error)}`)
          if (attempt === MAX_ATTEMPTS) throw lastError
          await sleep(2000 * attempt)
          continue
        }

        let body: CfRenderResponse
        try {
          body = (await res.json()) as CfRenderResponse
        } catch {
          throw new UpstreamError(`browser-rendering returned non-JSON envelope (status=${res.status})`)
        }

        const rateLimited = res.status === 429 || (body.success === false && (body.errors ?? []).some((e) => e.code === 2001))
        if (rateLimited) {
          lastError = new UpstreamError('browser-rendering rate limited (2001)')
          if (attempt === MAX_ATTEMPTS) throw lastError
          await sleep(3000 + 2000 * attempt)
          continue
        }
        if (body.success === false) {
          throw new UpstreamError(`browser-rendering error: ${JSON.stringify(body.errors ?? [])}`)
        }
        if (typeof body.result !== 'string') {
          throw new UpstreamError('browser-rendering returned no content')
        }
        return body.result
      }
      throw lastError
    },
  }
}
