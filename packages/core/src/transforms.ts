import type { FeedItem } from './types'

/** RSSHub 兼容 query 子集：limit / filter / filterout */
export interface FeedQuery {
  limit?: number
  filter?: string
  filterout?: string
}

export function parseFeedQuery(searchParams: URLSearchParams): FeedQuery {
  const limitRaw = searchParams.get('limit')
  const limit = limitRaw !== null && limitRaw !== '' ? Number(limitRaw) : undefined
  return {
    limit: limit !== undefined && Number.isFinite(limit) ? Math.trunc(limit) : undefined,
    filter: searchParams.get('filter') ?? undefined,
    filterout: searchParams.get('filterout') ?? undefined,
  }
}

function compile(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, 'i')
  } catch {
    return null
  }
}

function hit(regex: RegExp, item: FeedItem): boolean {
  return regex.test(item.title) || regex.test(item.description ?? '')
}

export function applyItemTransforms(items: FeedItem[], query: FeedQuery): FeedItem[] {
  let result = items
  // 非法 regex 视为未提供：宁可不过滤，也不让整条路由 500
  const include = query.filter !== undefined ? compile(query.filter) : null
  const exclude = query.filterout !== undefined ? compile(query.filterout) : null
  if (include !== null) result = result.filter((item) => hit(include, item))
  if (exclude !== null) result = result.filter((item) => !hit(exclude, item))
  if (query.limit !== undefined) result = result.slice(0, Math.max(0, query.limit))
  return result
}
