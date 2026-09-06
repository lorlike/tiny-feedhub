import type { Renderer } from '@tiny-feedhub/core'
import { browserlessRenderer } from './browserless'
import { cfBrowserRestRenderer } from './cf-browser-rest'

export { cfBrowserRestRenderer, type CfBrowserRestConfig } from './cf-browser-rest'
export { browserlessRenderer, type BrowserlessConfig } from './browserless'
export { toBrowserCookies, renderOptionsToPayload, RENDER_WAIT_MS } from './shared'

/**
 * 按环境变量选择渲染驱动：
 * - RENDERER_ENDPOINT（可选 RENDERER_TOKEN）→ 自建 Browserless 兼容服务（优先）
 * - RENDERER_ACCOUNT_ID + RENDERER_API_TOKEN → Cloudflare Browser Rendering REST
 * - RENDERER_DRIVER 显式指定 'browserless' | 'cf-browser-rest' | 'off' 时覆盖自动检测
 * 都未配置 → null（插件走直连路径）。
 */
export function createRenderer(secrets: Record<string, string | undefined>): Renderer | null {
  const explicit = secrets.RENDERER_DRIVER?.trim()
  const endpoint = secrets.RENDERER_ENDPOINT?.trim()
  const accountId = secrets.RENDERER_ACCOUNT_ID?.trim()
  const apiToken = secrets.RENDERER_API_TOKEN?.trim()

  if (explicit === 'off' || explicit === 'none') return null

  const wantBrowserless = explicit === 'browserless' || (explicit === undefined && endpoint !== undefined)
  const wantCf = explicit === 'cf-browser-rest' || (explicit === undefined && endpoint === undefined)

  if (wantBrowserless) {
    if (endpoint === undefined || endpoint === '') {
      console.warn('[browser] RENDERER_DRIVER=browserless 但未配置 RENDERER_ENDPOINT，渲染器停用')
      return null
    }
    return browserlessRenderer({ endpoint, token: secrets.RENDERER_TOKEN?.trim() || undefined })
  }
  if (wantCf) {
    if (accountId === undefined || accountId === '' || apiToken === undefined || apiToken === '') {
      console.warn('[browser] 需要 RENDERER_ACCOUNT_ID 与 RENDERER_API_TOKEN，渲染器停用')
      return null
    }
    return cfBrowserRestRenderer({ accountId, apiToken })
  }
  console.warn(`[browser] 未知的 RENDERER_DRIVER: ${explicit}，渲染器停用`)
  return null
}
