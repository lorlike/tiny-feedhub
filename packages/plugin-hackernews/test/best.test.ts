import { describe, expect, it, vi } from 'vitest'
import { createLogger, type RouteContext, type RuntimeEnv } from '@tiny-feedhub/core'
import { best } from '../src/index'

const env: RuntimeEnv = { secrets: {}, cache: null, kv: null, waitUntil: () => {}, renderer: null }

function makeCtx(overrides?: Partial<RouteContext>): RouteContext {
  return {
    params: {},
    query: new URLSearchParams(),
    cfg: {},
    env,
    fetch: vi.fn(),
    parseHtml: async () => {
      throw new Error('unused')
    },
    log: createLogger({ test: 'plugin-hackernews' }),
    ...overrides,
  }
}

const fixtures: Record<number, Record<string, unknown>> = {
  1: { id: 1, title: 'Foo & Bar', url: 'https://example.com/a', time: 1725600000, score: 42, descendants: 7, by: 'alice' },
  2: { id: 2, title: 'Ask HN: text only', time: 1725600060, score: 3, descendants: 1, by: 'bob', text: '<i>body</i>' },
  3: { id: 3, title: 'Third', time: 1725600120, score: 0 },
}

const fetchJson = vi.fn(async (input: string | URL) => {
  const url = String(input)
  if (url.endsWith('beststories.json')) return Response.json([1, 2, 3])
  const id = Number(/item\/(\d+)\.json$/.exec(url)?.[1])
  return Response.json(fixtures[id])
})

describe('hackernews/best', () => {
  it('builds FeedData from the HN API', async () => {
    const ctx = makeCtx({ fetch: fetchJson as unknown as RouteContext['fetch'] })
    const feed = await best.load(ctx)

    expect(feed.title).toBe('Hacker News: Best')
    expect(feed.items).toHaveLength(3)
    expect(feed.items[0]).toMatchObject({
      title: 'Foo & Bar',
      link: 'https://example.com/a',
      guid: 'hackernews-1',
      author: 'alice',
    })
    expect(feed.items[0].pubDate).toBeInstanceOf(Date)
    // 无外链的 item 回链到 HN 评论页
    expect(feed.items[1].link).toBe('https://news.ycombinator.com/item?id=2')
    expect(feed.items[1].description).toContain('<i>body</i>')
  })

  it('respects the limit query param', async () => {
    const ctx = makeCtx({
      fetch: fetchJson as unknown as RouteContext['fetch'],
      query: new URLSearchParams('limit=2'),
    })
    const feed = await best.load(ctx)
    expect(feed.items).toHaveLength(2)
  })
})
