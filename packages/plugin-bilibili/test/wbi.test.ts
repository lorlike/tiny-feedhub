import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { MIXIN_KEY_ENC_TAB, getMixinKey, keyFromUrl, signWbi } from '../src/wbi'

describe('wbi', () => {
  it('mixin table is a permutation of 0..63', () => {
    expect(MIXIN_KEY_ENC_TAB).toHaveLength(64)
    expect(new Set(MIXIN_KEY_ENC_TAB).size).toBe(64)
    expect(Math.max(...MIXIN_KEY_ENC_TAB)).toBe(63)
  })

  it('derives a 32-char mixin key', () => {
    expect(getMixinKey('a'.repeat(32), 'b'.repeat(32))).toHaveLength(32)
  })

  it('extracts keys from nav urls', () => {
    expect(keyFromUrl('https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png')).toBe(
      '7cd084941338484aae1ad9425b84077c',
    )
  })

  it('builds sorted, url-encoded query with w_rid appended', () => {
    const imgKey = '7cd084941338484aae1ad9425b84077c'
    const subKey = '4932ccb017c6b84ba09a8bfdd1b7e3c4'
    const query = signWbi({ foo: 'one one', bar: 'two two', baz: 3 }, imgKey, subKey, 1702204800)
    const [queryString, wRid] = query.split('&w_rid=')

    // 排序（bar < baz < foo < wts）、空格编码、wts 合并
    expect(queryString).toBe('bar=two%20two&baz=3&foo=one%20one&wts=1702204800')
    // w_rid 与规范一致：md5(query + mixinKey)
    expect(wRid).toBe(createHash('md5').update(queryString + getMixinKey(imgKey, subKey)).digest('hex'))
  })

  it("strips !'()* from values", () => {
    const query = signWbi({ q: "a!b'c(d)e*f" }, 'x'.repeat(32), 'y'.repeat(32), 1)
    expect(query.startsWith('q=abcdef&wts=1&w_rid=')).toBe(true)
  })
})
