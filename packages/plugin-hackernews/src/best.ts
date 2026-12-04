import { DEFAULT_FEED_TTL_SECONDS, type RoutePlugin } from '@tiny-feedhub/core'

const API_BASE = 'https://hacker-news.firebaseio.com/v0'
const DEFAULT_LIMIT = 30
const MAX_LIMIT = 60

interface HNItem {
  id: number
  title?: string
  url?: string
  time?: number
  score?: number
  descendants?: number
  text?: string
  by?: string
}

export const best = {
  name: 'hackernews/best',
  path: '/hackernews/best',
  ttl: DEFAULT_FEED_TTL_SECONDS,

  async load(ctx) {
    const requested = Number(ctx.query.get('limit'))
    const limit = Number.isFinite(requested) && requested > 0 ? Math.min(Math.trunc(requested), MAX_LIMIT) : DEFAULT_LIMIT

    const storyIds = (await ctx.fetch(`${API_BASE}/beststories.json`).then((res) => res.json())) as number[]

    const items = await Promise.all(
      storyIds.slice(0, limit).map(async (id) => {
        const item = (await ctx.fetch(`${API_BASE}/item/${id}.json`).then((res) => res.json())) as HNItem
        const commentsUrl = `https://news.ycombinator.com/item?id=${id}`
        const meta = [`score: ${item.score ?? 0}`, `comments: ${item.descendants ?? 0}`]
        const description = item.text !== undefined ? `${item.text}<p>${meta.join(' · ')}</p>` : `<p>${meta.join(' · ')}</p>`
        return {
          title: item.title ?? `#${id}`,
          link: item.url ?? commentsUrl,
          guid: `hackernews-${id}`,
          pubDate: item.time !== undefined ? new Date(item.time * 1000) : undefined,
          author: item.by,
          description: `${description}<p><a href="${commentsUrl}">Comments</a></p>`,
        }
      }),
    )

    return {
      title: 'Hacker News: Best',
      link: 'https://news.ycombinator.com/best',
      description: 'Best stories on Hacker News',
      items,
    }
  },
} satisfies RoutePlugin
