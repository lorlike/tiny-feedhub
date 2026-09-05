import type { FeedData, FeedItem } from './types'

export function escapeXml(text: string): string {
  return text.replace(/[<>&'"]/g, (ch) =>
    ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : ch === "'" ? '&apos;' : '&quot;',
  )
}

function cdata(text: string): string {
  return `<![CDATA[${text.replace(/\]\]>/g, ']]]]><![CDATA[>')}]]>`
}

function renderItem(item: FeedItem): string {
  const lines = [
    '    <item>',
    `      <title>${escapeXml(item.title)}</title>`,
    `      <link>${escapeXml(item.link)}</link>`,
    `      <guid isPermaLink="false">${escapeXml(item.guid ?? item.link)}</guid>`,
  ]
  if (item.pubDate !== undefined) lines.push(`      <pubDate>${item.pubDate.toUTCString()}</pubDate>`)
  if (item.author !== undefined) lines.push(`      <dc:creator>${escapeXml(item.author)}</dc:creator>`)
  if (item.description !== undefined) lines.push(`      <description>${cdata(item.description)}</description>`)
  lines.push('    </item>')
  return lines.join('\n')
}

export function buildRss(feed: FeedData): string {
  const channelLines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    '  <channel>',
    `    <title>${escapeXml(feed.title)}</title>`,
    `    <link>${escapeXml(feed.link)}</link>`,
    `    <description>${escapeXml(feed.description ?? '')}</description>`,
  ]
  return [...channelLines, ...feed.items.map(renderItem), '  </channel>', '</rss>', ''].join('\n')
}
