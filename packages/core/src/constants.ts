/**
 * 跨包共享常量。
 *
 * 原则：只放**插件契约需要**或**多处引用**的值。
 * - 站点私有的东西（API 地址、UA、风控参数）留在各插件包内
 * - host 私有的东西（缓存实现细节、内部端点路径）留在 `src/`
 */

// --- 时间单位：让 `30 * DAY` 替代 `30 * 24 * 3600`，避免单位歧义 ---
export const SECOND = 1
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

/** RSS 缓存默认 TTL（秒）：插件未声明、装配未覆盖时兜底 */
export const DEFAULT_FEED_TTL_SECONDS = 30 * MINUTE

/** 上游 fetch 默认超时（毫秒） */
export const UPSTREAM_TIMEOUT_MS = 15_000

/** 上游 fetch 默认重试次数（不含首次请求） */
export const UPSTREAM_RETRIES = 1
