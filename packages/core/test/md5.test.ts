import { createHash, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { md5 } from '../src/md5'

// 经 node:crypto 仲裁过的测试向量
const vectors: Array<[string, string]> = [
  ['', 'd41d8cd98f00b204e9800998ecf8427e'],
  ['a', '0cc175b9c0f1b6a831c399e269772661'],
  ['abc', '900150983cd24fb0d6963f7d28e17f72'],
  ['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
  ['abcdefghijklmnopqrstuvwxyz', 'c3fcd3d76192e4007dfb496cca67e13b'],
  // 56 字节：填充后跨入第二个 64 字节块
  ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '8215ef0796a20bcaaae116d3876c664a'],
  // 80 字节：多块
  ['12345678901234567890123456789012345678901234567890123456789012345678901234567890', '57edf4a22be3c955ac49da2e2107b67a'],
  ['The quick brown fox jumps over the lazy dog', '9e107d9d372bb6826bd81d3542a419d6'],
]

describe('md5', () => {
  it.each(vectors)('md5(%j) === %s', (input, expected) => {
    expect(md5(input)).toBe(expected)
  })

  it('accepts bytes', () => {
    expect(md5(new TextEncoder().encode('abc'))).toBe('900150983cd24fb0d6963f7d28e17f72')
  })

  it('matches node crypto across padding boundary lengths and random inputs', () => {
    // 54..66 覆盖 0x80 与长度字段落块的所有边界组合，再补随机输入
    for (let length = 54; length <= 66; length++) {
      const input = 'x'.repeat(length)
      expect(md5(input)).toBe(createHash('md5').update(input).digest('hex'))
    }
    for (let i = 0; i < 20; i++) {
      const bytes = randomBytes(1 + ((i * 37) % 200))
      expect(md5(bytes)).toBe(createHash('md5').update(bytes).digest('hex'))
    }
  })
})
