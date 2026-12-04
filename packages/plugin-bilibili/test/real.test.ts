import { describe, expect, it } from 'vitest'
import { createLogger, createUpstreamFetch, type RouteContext, type RuntimeEnv } from '@tiny-feedhub/core'
import { userVideo } from '../src/index'

// 真实 API 联调：
//   RUN_REAL_TESTS=1 pnpm vitest run packages/plugin-bilibili/test/real.test.ts
// BILIBILI_COOKIE 由 test/setup-env.ts 自动从 .env 读取，无需手动 export；
// 命令行显式传的值优先（如 BILIBILI_COOKIE='SESSDATA=...' BILIBILI_UID=206214）。
// 可选 BILIBILI_UID（默认 3546765536004490，即阳子YoungZi）。
// 注意：bilibili 风控门呈概率性放行，数据中心 IP 偶发 412；插件内已带 3 次重试。
const runReal = process.env.RUN_REAL_TESTS === '1' && Boolean(process.env.BILIBILI_COOKIE)

function makeContext(uid: string): RouteContext {
  const env: RuntimeEnv = {
    secrets: { BILIBILI_COOKIE: process.env.BILIBILI_COOKIE! },
    cache: null,
    waitUntil: () => {},
    upstream: null,
  }
  return {
    params: { uid },
    query: new URLSearchParams(),
    cfg: {},
    env,
    fetch: createUpstreamFetch(),
    parseHtml: async () => {
      throw new Error('unused')
    },
    log: createLogger({ test: 'bilibili-real' }),
  }
}

describe.skipIf(!runReal)('bilibili real api (wbi signed + cookie)', () => {
  it('loads user videos from the live api', async () => {
    const uid = process.env.BILIBILI_UID ?? '3546765536004490'
    const feed = await userVideo.load(makeContext(uid))

    console.log(`[real] uid=${uid} title=${feed.title} items=${feed.items.length}`)
    // 打印最新前 3 条，便于肉眼确认时间倒序与标题正确性
    for (const [index, item] of feed.items.slice(0, 3).entries()) {
      const pubDate = item.pubDate?.toISOString() ?? 'n/a'
      console.log(`[real] #${index + 1} ${pubDate} ${item.title}`)
    }
    expect(feed.items.length).toBeGreaterThan(0)
    expect(feed.items[0]!.link).toMatch(/^https:\/\/www\.bilibili\.com\/video\//)
    expect(feed.items[0]!.title).not.toBe('')
    expect(feed.items[0]!.author).not.toBe('')
  }, 120_000)
})
