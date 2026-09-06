import type { RenderOptions } from '@tiny-feedhub/core'

export const RENDER_WAIT_MS = 5000

/**
 * 把 Cookie 头拆成浏览器 cookie 对象；domain 用注册域（.bilibili.com），
 * 因为 bilibili 的 gaia 挑战需要跨子域读写 Cookie，host-only 会导致 -352
 */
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

export function renderOptionsToPayload(opts: RenderOptions | undefined, url: string): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    url,
    waitForTimeout: RENDER_WAIT_MS,
  }
  const cookies = toBrowserCookies(opts?.cookies, url)
  if (cookies !== undefined) payload.cookies = cookies
  return payload
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
