import { md5 } from '@tiny-feedhub/core'

// wbi 混淆表：bilibili-API-collect 公开的固定常量（64 项，0..63 的一个排列）
export const MIXIN_KEY_ENC_TAB: readonly number[] = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40,
  61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11,
  36, 20, 34, 44, 52,
]

/** img_key + sub_key 经混淆表重排后截取前 32 位 */
export function getMixinKey(imgKey: string, subKey: string): string {
  const raw = imgKey + subKey
  return MIXIN_KEY_ENC_TAB.map((index) => raw[index]).join('').slice(0, 32)
}

/** 从 nav 接口的 img_url/sub_url 提取 key：去路径与扩展名 */
export function keyFromUrl(url: string): string {
  const file = url.split('/').pop() ?? ''
  return file.replace(/\.[a-zA-Z0-9]+$/, '')
}

/**
 * wbi 签名（bilibili-API-collect 规范）：
 * 1. 合并 wts → 所有参数按 key 字典序排序
 * 2. value 过滤掉 !'()* 后 encodeURIComponent
 * 3. w_rid = md5(query + mixinKey)
 * 返回可直接拼接的查询串（含 wts 与 w_rid，顺序即签名顺序）。
 */
export function signWbi(
  params: Record<string, string | number>,
  imgKey: string,
  subKey: string,
  wts: number,
): string {
  const merged: Record<string, string> = {}
  for (const [key, value] of Object.entries(params)) {
    merged[key] = String(value)
  }
  merged.wts = String(wts)

  const query = Object.keys(merged)
    .sort()
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(merged[key].replace(/[!'()*]/g, ''))}`)
    .join('&')

  const wRid = md5(query + getMixinKey(imgKey, subKey))
  return `${query}&w_rid=${wRid}`
}
