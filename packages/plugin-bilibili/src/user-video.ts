import {
  CredentialError,
  DAY,
  DEFAULT_FEED_TTL_SECONDS,
  HOUR,
  UpstreamError,
  UpstreamRateLimited,
  escapeXml,
  type RouteContext,
  type RoutePlugin,
} from '@tiny-feedhub/core'
import { keyFromUrl, signWbi } from './wbi'

const NAV = 'https://api.bilibili.com/x/web-interface/nav'
const SPI = 'https://api.bilibili.com/x/frontend/finger/spi'
const ARC_SEARCH = 'https://api.bilibili.com/x/space/wbi/arc/search'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'

const DEFAULT_PS = 30
const MAX_PS = 50
const GATE_ATTEMPTS = 3
const GATE_DELAY_MS = 1200
const GATE_DELAY_JITTER_MS = 800
const WBI_TTL_MS = 12 * HOUR * 1000
const BUVID_TTL_MS = 30 * DAY * 1000
/** 插件私有记录的缓存 key 前缀（存在 Cache API 里，与 feed 响应缓存同一层） */
const PLUGIN_CACHE_PREFIX = 'https://cache.tiny-feedhub.internal/bili'
const WBI_CACHE_KEY = 'wbi:v1'
const BUVID_CACHE_KEY = 'buvid:v1'

interface WbiKeys {
  imgKey: string
  subKey: string
  expiresAt: number
}

interface Buvid {
  b3: string
  b4: string
  expiresAt: number
}

/** /x/space/wbi/arc/search 的 vlist 条目 */
interface VlistItem {
  aid?: number
  bvid?: string
  title?: string
  description?: string
  pic?: string
  created?: number
  length?: string
  play?: number
  video_review?: number
  author?: string
}

interface BilibiliResponse<T> {
  code?: number
  message?: string
  data?: T
}

interface VlistData {
  list?: { vlist?: VlistItem[] }
}

type VideoListOutcome =
  | { kind: 'ok'; body: BilibiliResponse<VlistData> }
  | { kind: 'gate' }

/**
 * 插件私有缓存：用 Cache API 存 wbi key / buvid，省掉一次 KV 依赖。
 *
 * 与 feed 响应缓存的区别：这里存的是凭证类数据，TTL 由调用方按剩余有效期给出。
 * 失败一律静默——缓存只是优化，拿不到就重新取。
 */
async function readCacheJson(ctx: RouteContext, name: string): Promise<unknown> {
  if (ctx.env.cache === null) return null
  try {
    const res = await ctx.env.cache.get(`${PLUGIN_CACHE_PREFIX}/${name}`)
    return res === undefined ? null : (JSON.parse(await res.text()) as unknown)
  } catch {
    return null
  }
}

async function writeCacheJson(ctx: RouteContext, name: string, value: unknown, ttlSeconds: number): Promise<void> {
  if (ctx.env.cache === null) return
  try {
    await ctx.env.cache.put(
      `${PLUGIN_CACHE_PREFIX}/${name}`,
      new Response(JSON.stringify(value), {
        headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${Math.max(1, Math.floor(ttlSeconds))}` },
      }),
    )
  } catch {
    // 缓存写失败不影响主流程
  }
}

async function safeJson(res: Response, what: string): Promise<BilibiliResponse<unknown>> {
  try {
    return (await res.json()) as BilibiliResponse<unknown>
  } catch {
    throw new UpstreamError(`bilibili ${what} returned non-JSON response (status=${res.status})`)
  }
}

const gateDelay = () =>
  new Promise((resolve) => setTimeout(resolve, GATE_DELAY_MS + Math.random() * GATE_DELAY_JITTER_MS))
const isGateCode = (code: number | undefined) => code === -412 || code === -352

function requestHeaders(ctx: RouteContext, uid: string, cookie: string): Record<string, string> {
  return {
    'user-agent': UA,
    referer: `https://space.bilibili.com/${uid}/`,
    origin: 'https://space.bilibili.com',
    accept: 'application/json, text/plain, */*',
    'accept-language': 'zh-CN,zh;q=0.9',
    cookie,
  }
}

function signArcSearch(uid: string, ps: number, keys: WbiKeys): string {
  return signWbi(
    { mid: uid, ps, tid: 0, pn: 1, keyword: '', order: 'pubdate', platform: 'web', web_location: '1550101', order_avoided: 'true' },
    keys.imgKey,
    keys.subKey,
    Math.floor(Date.now() / 1000),
  )
}

// ---------------------------------------------------------------------------
// 数据获取：bilibili 风控查的是设备指纹（buvid3/buvid4/b_lsid），不是 IP 也不是浏览器。
// 普通 fetch + 完整 Cookie 即可；-352 表示缺指纹，由 getBuvid() 补。
// ---------------------------------------------------------------------------

/** buvid3/buvid4：提升直连过风控概率；spi 带凭证重试，最终失败容忍（返回 null） */
async function getBuvid(ctx: RouteContext, cookie: string): Promise<Buvid | null> {
  const cached = (await readCacheJson(ctx, BUVID_CACHE_KEY)) as Buvid | null
  if (cached !== null && typeof cached.b3 === 'string' && typeof cached.b4 === 'string' && cached.expiresAt > Date.now()) {
    return cached
  }
  for (let attempt = 1; attempt <= GATE_ATTEMPTS; attempt++) {
    const res = await ctx.fetch(SPI, {
      headers: { 'user-agent': UA, referer: 'https://www.bilibili.com/', cookie },
    })
    if (res.status === 412) {
      ctx.log.warn({ gate: 'spi-http-412', attempt })
      if (attempt === GATE_ATTEMPTS) break
      await gateDelay()
      continue
    }
    const body = (await safeJson(res, 'spi')) as BilibiliResponse<{ b_3?: string; b_4?: string }>
    if (isGateCode(body.code)) {
      ctx.log.warn({ gate: `spi-code-${body.code ?? ''}`, attempt })
      if (attempt === GATE_ATTEMPTS) break
      await gateDelay()
      continue
    }
    const b3 = body.data?.b_3
    const b4 = body.data?.b_4
    if (!b3 || !b4) break
    const buvid: Buvid = { b3, b4, expiresAt: Date.now() + BUVID_TTL_MS }
    await writeCacheJson(ctx, BUVID_CACHE_KEY, buvid, (buvid.expiresAt - Date.now()) / 1000)
    return buvid
  }
  ctx.log.warn({ buvid: 'unavailable' })
  return null
}

/** 合成 Cookie：用户凭证优先；ensureBuvid 时才尝试 spi（可能仍拿不到） */
async function buildCookie(ctx: RouteContext, ensureBuvid: boolean): Promise<string> {
  const configured = (ctx.env.secrets.BILIBILI_COOKIE ?? '').trim().replace(/;+$/, '')
  if (/buvid3=/.test(configured)) return configured

  const cached = (await readCacheJson(ctx, BUVID_CACHE_KEY)) as Buvid | null
  if (cached !== null && typeof cached.b3 === 'string' && typeof cached.b4 === 'string' && cached.expiresAt > Date.now()) {
    return `${configured}; buvid3=${cached.b3}; buvid4=${cached.b4}; b_nut=${Math.floor(Date.now() / 1000)}`
  }
  if (!ensureBuvid) return configured

  const buvid = await getBuvid(ctx, configured)
  if (buvid === null) return configured
  return `${configured}; buvid3=${buvid.b3}; buvid4=${buvid.b4}; b_nut=${Math.floor(Date.now() / 1000)}`
}

async function getWbiKeysDirect(ctx: RouteContext, cookie: string, forceRefresh = false): Promise<WbiKeys> {
  if (!forceRefresh) {
    const cached = (await readCacheJson(ctx, WBI_CACHE_KEY)) as WbiKeys | null
    if (
      cached !== null &&
      typeof cached.imgKey === 'string' &&
      typeof cached.subKey === 'string' &&
      typeof cached.expiresAt === 'number' &&
      cached.expiresAt > Date.now()
    ) {
      return cached
    }
  }

  for (let attempt = 1; attempt <= GATE_ATTEMPTS; attempt++) {
    const res = await ctx.fetch(NAV, { headers: requestHeaders(ctx, '0', cookie) })
    if (res.status === 412) {
      ctx.log.warn({ gate: 'nav-http-412', attempt })
      if (attempt === GATE_ATTEMPTS) break
      await gateDelay()
      continue
    }
    const body = (await safeJson(res, 'nav')) as BilibiliResponse<{ wbi_img?: { img_url?: string; sub_url?: string } }>
    if (isGateCode(body.code)) {
      ctx.log.warn({ gate: `nav-code-${body.code ?? ''}`, attempt })
      if (attempt === GATE_ATTEMPTS) break
      await gateDelay()
      continue
    }
    const imgUrl = body.data?.wbi_img?.img_url
    const subUrl = body.data?.wbi_img?.sub_url
    if (!imgUrl || !subUrl) {
      throw new UpstreamError(`bilibili nav api returned no wbi keys (code=${body.code})`)
    }
    const keys: WbiKeys = {
      imgKey: keyFromUrl(imgUrl),
      subKey: keyFromUrl(subUrl),
      expiresAt: Date.now() + WBI_TTL_MS,
    }
    await writeCacheJson(ctx, WBI_CACHE_KEY, keys, (keys.expiresAt - Date.now()) / 1000)
    return keys
  }
  throw new UpstreamRateLimited('bilibili nav 被风控拦截且重试无效：确认 BILIBILI_COOKIE 有效，或稍后重试')
}

async function fetchVideoList(
  ctx: RouteContext,
  uid: string,
  ps: number,
  keys: WbiKeys,
  cookie: string,
): Promise<VideoListOutcome> {
  const query = signArcSearch(uid, ps, keys)
  const headers = requestHeaders(ctx, uid, cookie)

  for (let attempt = 1; attempt <= GATE_ATTEMPTS; attempt++) {
    const res = await ctx.fetch(`${ARC_SEARCH}?${query}`, { headers })
    if (res.status === 412) {
      ctx.log.warn({ gate: 'http-412', attempt })
      if (attempt === GATE_ATTEMPTS) return { kind: 'gate' }
      await gateDelay()
      continue
    }
    const body = (await safeJson(res, 'arc/search')) as BilibiliResponse<VlistData>
    if (isGateCode(body.code)) {
      ctx.log.warn({ gate: `code-${body.code ?? ''}`, attempt })
      if (attempt === GATE_ATTEMPTS) return { kind: 'gate' }
      await gateDelay()
      continue
    }
    return { kind: 'ok', body }
  }
  return { kind: 'gate' }
}

async function loadBodyDirect(ctx: RouteContext, uid: string, ps: number): Promise<BilibiliResponse<VlistData>> {
  // 第一轮：SESSDATA（+缓存里已存的 buvid）直连
  const baseCookie = await buildCookie(ctx, false)
  let keys = await getWbiKeysDirect(ctx, baseCookie)
  let outcome = await fetchVideoList(ctx, uid, ps, keys, baseCookie)

  // 第二轮：被风控且还没有 buvid 时，补 buvid 再来一轮
  if (outcome.kind === 'gate') {
    const buvidCookie = await buildCookie(ctx, true)
    if (buvidCookie !== baseCookie) {
      outcome = await fetchVideoList(ctx, uid, ps, keys, buvidCookie)
    }
  }
  if (outcome.kind === 'gate') {
    throw new UpstreamRateLimited(
      'bilibili 风控拦截（412/-412/-352）且重试无效：确认 BILIBILI_COOKIE 有效（设备指纹 buvid3/buvid4/b_lsid），或稍后重试',
    )
  }

  let body = outcome.body
  if (body.code === -403) {
    // 签名校验失败通常是 wbi key 已轮换：强制刷新后重试一次
    keys = await getWbiKeysDirect(ctx, baseCookie, true)
    outcome = await fetchVideoList(ctx, uid, ps, keys, baseCookie)
    if (outcome.kind === 'gate') {
      throw new UpstreamRateLimited('bilibili 风控拦截（-403 后重试无效）：稍后重试')
    }
    body = outcome.body
  }
  return body
}

// ---------------------------------------------------------------------------
// 共享：vlist → FeedData
// ---------------------------------------------------------------------------

function toFeedItem(video: VlistItem) {
  const bvid = video.bvid ?? `av${video.aid ?? 0}`
  const pic = video.pic?.replace(/^http:/, 'https:')
  const meta = [
    video.length !== undefined ? `时长 ${video.length}` : undefined,
    video.play !== undefined ? `播放 ${video.play}` : undefined,
    video.video_review !== undefined ? `弹幕 ${video.video_review}` : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(' · ')
  const descriptionText =
    video.description !== undefined && video.description !== ''
      ? `<p>${escapeXml(video.description).replace(/\n/g, '<br>')}</p>`
      : ''

  return {
    title: video.title ?? bvid,
    link: `https://www.bilibili.com/video/${bvid}`,
    guid: `bilibili-${bvid}`,
    pubDate: video.created !== undefined ? new Date(video.created * 1000) : undefined,
    author: video.author,
    description: [
      // bilibili 图床校验 Referer：带外站 Referer 会返回 403，
      // referrerpolicy="no-referrer" 让阅读器/浏览器发图时完全不带 Referer
      pic !== undefined && pic !== ''
        ? `<p><img src="${escapeXml(pic)}" referrerpolicy="no-referrer"></p>`
        : undefined,
      meta !== '' ? `<p>${escapeXml(meta)}</p>` : undefined,
      descriptionText !== '' ? descriptionText : undefined,
    ]
      .filter((part) => part !== undefined)
      .join(''),
  }
}

export const userVideo = {
  name: 'bilibili/user-video',
  path: '/bilibili/user/video/:uid',
  ttl: DEFAULT_FEED_TTL_SECONDS,
  // 数据中心 IP 匿名请求过不了 bilibili 风控门，SESSDATA 是事实上的硬要求
  needSecrets: ['BILIBILI_COOKIE'],
  // Workers 出口 IP 可能被按段封禁；配了 PROXY_ENDPOINT 时走固定 IP 转发，未配则静默降级
  needFixedIp: true,

  async load(ctx) {
    const uid = ctx.params.uid
    const requested = Number(ctx.query.get('limit'))
    const ps =
      Number.isFinite(requested) && requested > 0 ? Math.min(Math.trunc(requested), MAX_PS) : DEFAULT_PS
    const cookie = (ctx.env.secrets.BILIBILI_COOKIE ?? '').trim().replace(/;+$/, '')

    const body = await loadBodyDirect(ctx, uid, ps)

    if (body.code === -101) {
      throw new CredentialError('BILIBILI_COOKIE 已失效，请更换', 'expired')
    }
    if (body.code !== 0) {
      throw new UpstreamError(`bilibili api code=${body.code} message=${body.message ?? 'unknown'}`)
    }

    const videos = body.data?.list?.vlist ?? []
    const author = videos.find((video) => video.author !== undefined)?.author ?? uid
    return {
      title: `${author} 的 bilibili 投稿`,
      link: `https://space.bilibili.com/${uid}/video`,
      description: `${author} 的 bilibili 最新投稿`,
      items: videos.map(toFeedItem),
    }
  },
} satisfies RoutePlugin
