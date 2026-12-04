import { createUpstreamFetch, type RuntimeEnv } from '@tiny-feedhub/core'

/**
 * 管理页专用：按 uid 查 bilibili 用户名，用来确认订阅参数没填错。
 *
 * 走 `/x/web-interface/card`——它不像 `arc/search` 那样强制 wbi 签名，
 * 实测不带 Cookie 也能返回；带 Cookie 只是降低被风控的概率。
 * 只读一次、不重试：管理动作由人触发，重试反而更容易触发限流。
 */

const CARD_API = 'https://api.bilibili.com/x/web-interface/card'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

const UID_RE = /^\d{1,19}$/

export type BiliUserLookup =
  | { ok: true; uid: string; name: string; face?: string; follower?: number; archiveCount?: number }
  | { ok: false; error: string; code?: number }

interface CardResponse {
  code: number
  message?: string
  data?: {
    card?: { mid?: string; name?: string; face?: string }
    follower?: number
    archive_count?: number
  } | null
}

export function isValidUid(uid: string): boolean {
  return UID_RE.test(uid)
}

export async function lookupBiliUser(uid: string, env: RuntimeEnv): Promise<BiliUserLookup> {
  if (!isValidUid(uid)) return { ok: false, error: 'ID 必须是纯数字' }

  const headers: Record<string, string> = { 'user-agent': UA, accept: 'application/json' }
  const cookie = env.secrets.BILIBILI_COOKIE
  if (cookie !== undefined && cookie !== '') headers.cookie = cookie

  const doFetch = env.upstream ?? createUpstreamFetch({ headers: { 'user-agent': UA }, retries: 0 })

  let response: Response
  try {
    response = await doFetch(`${CARD_API}?mid=${encodeURIComponent(uid)}`, { headers, timeoutMs: 10_000 })
  } catch (cause) {
    return { ok: false, error: `请求 bilibili 失败：${cause instanceof Error ? cause.message : String(cause)}` }
  }

  if (!response.ok) return { ok: false, error: `bilibili 返回 HTTP ${response.status}` }

  let body: CardResponse
  try {
    body = (await response.json()) as CardResponse
  } catch {
    return { ok: false, error: 'bilibili 返回了非 JSON 响应' }
  }

  if (body.code !== 0) {
    // -404 = 该 mid 不存在；其余（412/-352 等）是风控，提示语要能区分
    const error = body.code === -404 ? '该 ID 不存在' : `bilibili 返回 ${body.code}${body.message ? `（${body.message}）` : ''}`
    return { ok: false, error, code: body.code }
  }

  const card = body.data?.card
  if (card?.name === undefined || card.name === '') return { ok: false, error: '响应里没有用户信息' }

  return {
    ok: true,
    uid: card.mid ?? uid,
    name: card.name,
    ...(card.face === undefined ? {} : { face: card.face }),
    ...(body.data?.follower === undefined ? {} : { follower: body.data.follower }),
    ...(body.data?.archive_count === undefined ? {} : { archiveCount: body.data.archive_count }),
  }
}
