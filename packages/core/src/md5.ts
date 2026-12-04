import { md5 as nobleMd5 } from '@noble/hashes/legacy.js'
import { bytesToHex } from '@noble/hashes/utils.js'

/**
 * MD5 十六进制摘要。
 *
 * WebCrypto 不提供 MD5（wbi 签名与 ETag 需要），所以用 `@noble/hashes`——
 * 纯 JS、零依赖、经审计的实现，而非自己手写压缩函数。
 */
export function md5(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  return bytesToHex(nobleMd5(bytes))
}
