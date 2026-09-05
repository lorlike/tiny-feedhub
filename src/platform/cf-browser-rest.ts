import { UpstreamError, type RenderOptions, type Renderer } from '@tiny-feedhub/core'

const MAX_ATTEMPTS = 3

interface CfRenderResponse {
  success?: boolean
  errors?: Array<{ code: number; message: string }>
  result?: string
}

/** 把 Cookie 头拆成浏览器 cookie 对象；domain 用注册域（.bilibili.com），
 *  因为 bilibili 的 gaia 挑战需要跨子域读写 Cookie，host-only 会导致 -352 */
export function toBrowserCookies(cookies: string | undefined, url: string): Array<Record<string, string>> | undefined {
  if (!cookies) return undefined
  let domain: string
  try {
    const host = new URL(url).hostname
    const labels = host.split('.')
    domain = `.${labels.length > 2 ? labels.slice(-2).join('.') : host}`
  } catch {
    return undefined
  }
  const list = cookies.split(';').flatMap((pair) => {
    const trimmed = pair.trim()
    const eq = trimmed.indexOf('=')
    if (eq <= 0) return []
    return [{ name: trimmed.slice(0, eq), value: trimmed.slice(eq + 1), domain, path: '/' }]
  })
  return list.length > 0 ? list : undefined
}

/**
 * Cloudflare Browser Rendering REST 渲染器（免费计划可用）：
 * 真 Chrome 渲染目标页并返回最终 HTML/JSON 文本，可注入 Cookie。
 * 免费层限流较紧（code 2001），带重试。
 */
export function cfBrowserRestRenderer(accountId: string, apiToken: string): Renderer {
  return {
    async render(url: string, opts?: RenderOptions): Promise<string> {
      const payload: Record<string, unknown> = {
        url,
        waitForTimeout: 5000,
        rejectResourceTypes: ['image', 'font', 'media', 'stylesheet'],
      }
      const cookies = toBrowserCookies(opts?.cookies, url)
      if (cookies !== undefined) payload.cookies = cookies

      let lastError: Error = new UpstreamError('browser-rendering failed')
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        let res: Response
        try {
          res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/browser-rendering/content`, {
            method: 'POST',
            headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
        } catch (error) {
          lastError = new UpstreamError(`browser-rendering fetch failed: ${String(error)}`)
          if (attempt === MAX_ATTEMPTS) throw lastError
          await new Promise((resolve) => setTimeout(resolve, 2000 * attempt))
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
          await new Promise((resolve) => setTimeout(resolve, 3000 + 2000 * attempt))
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
