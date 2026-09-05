import { describe, expect, it } from 'vitest'
import { buildRss } from '../src/feed'
import { applyItemTransforms, parseFeedQuery } from '../src/transforms'
import type { FeedData } from '../src/types'

describe('buildRss', () => {
  const feed: FeedData = {
    title: 'Channel <Title> & More',
    link: 'https://example.com/?a=1&b=2',
    description: 'desc',
    items: [
      {
        title: 'Item with & <tags> "quotes"',
        link: 'https://example.com/1',
        pubDate: new Date(0),
        author: 'alice',
        description: '<p>hello </p><script>x</script>',
      },
      {
        title: 'CDATA breaker',
        link: 'https://example.com/2',
        description: 'tricky ]]> sequence',
      },
    ],
  }

  it('escapes XML in title/link and wraps description in CDATA', () => {
    const xml = buildRss(feed)
    expect(xml).toContain('<title>Channel &lt;Title&gt; &amp; More</title>')
    expect(xml).toContain('<link>https://example.com/?a=1&amp;b=2</link>')
    expect(xml).toContain('<title>Item with &amp; &lt;tags&gt; &quot;quotes&quot;</title>')
    expect(xml).toContain('<description><![CDATA[<p>hello </p><script>x</script>]]></description>')
  })

  it('splits CDATA terminator sequences safely', () => {
    const xml = buildRss(feed)
    expect(xml).toContain('tricky ]]]]><![CDATA[> sequence')
    expect(xml).toContain('<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">')
  })

  it('emits pubDate as RFC822 and falls back guid to link', () => {
    const xml = buildRss(feed)
    expect(xml).toContain('<pubDate>Thu, 01 Jan 1970 00:00:00 GMT</pubDate>')
    expect(xml).toContain('<guid isPermaLink="false">https://example.com/2</guid>')
    expect(xml).toContain('<dc:creator>alice</dc:creator>')
  })
})

describe('applyItemTransforms', () => {
  const items = [
    { title: 'Foo report', link: 'a', description: '<p>alpha</p>' },
    { title: 'Bar report', link: 'b', description: '<p>beta</p>' },
    { title: 'Foo update', link: 'c', description: '<p>gamma</p>' },
  ]

  it('parses RSSHub-style query params', () => {
    const q = parseFeedQuery(new URLSearchParams('limit=2&filter=foo&filterout=update'))
    expect(q).toEqual({ limit: 2, filter: 'foo', filterout: 'update' })
  })

  it('applies filter, filterout and limit', () => {
    const q = parseFeedQuery(new URLSearchParams('filter=foo&filterout=update'))
    expect(applyItemTransforms(items, q).map((i) => i.link)).toEqual(['a'])
  })

  it('limits items', () => {
    const q = parseFeedQuery(new URLSearchParams('limit=1'))
    expect(applyItemTransforms(items, q)).toHaveLength(1)
  })

  it('ignores invalid regex instead of throwing', () => {
    const q = parseFeedQuery(new URLSearchParams('filter=('))
    expect(applyItemTransforms(items, q)).toHaveLength(3)
  })
})
