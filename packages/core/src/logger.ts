import type { LogFields, Logger } from './types'

/**
 * 日志级别；`silent` 关闭所有输出。
 *
 * 由 `LOG_LEVEL` 环境变量控制（host 适配层传入）：
 * - 未设置 / `silent` → 静默（生产默认：Workers 日志台里不会有任何输出）
 * - `info` / `warn` / `error` → 本地开发用，只输出该级别及以上
 *
 * 输出形态是**对象**而非 JSON 字符串，原因见下方 `emit()` 注释。
 */
export type LogLevel = 'silent' | 'info' | 'warn' | 'error'

const LEVELS: LogLevel[] = ['silent', 'info', 'warn', 'error']

export function parseLogLevel(raw: string | undefined): LogLevel {
  const value = raw?.trim().toLowerCase()
  return LEVELS.includes(value as LogLevel) ? (value as LogLevel) : 'silent'
}

/**
 * 级别阈值比较：已配置级别 ≤ 事件级别才输出（info 产出 info/warn/error，warn 只产 warn/error）。
 * silent 是单独的关闭开关，不参与排序。
 */
function isEnabled(current: LogLevel, level: Exclude<LogLevel, 'silent'>): boolean {
  if (current === 'silent') return false
  return LEVELS.indexOf(level) >= LEVELS.indexOf(current)
}

export function createLogger(base: LogFields = {}, level: LogLevel = 'silent'): Logger {
  const emit = (target: Exclude<LogLevel, 'silent'>, fields: LogFields) => {
    if (!isEnabled(level, target)) return
    const event: LogFields = { level: target, time: new Date().toISOString(), ...base, ...fields }
    // 直接传对象，不要 JSON.stringify：
    // Workers Logs 会把每个 key 拆成可查询/可聚合的索引字段；
    // 先转成字符串的话整行只落在 message 里，只能全文匹配。
    // 本地 `wrangler dev` 会按对象多行打印（失去单行 JSON 的 grep 便利）。
    if (target === 'error') console.error(event)
    else if (target === 'warn') console.warn(event)
    else console.log(event)
  }

  return {
    info: (fields) => emit('info', fields),
    warn: (fields) => emit('warn', fields),
    error: (fields) => emit('error', fields),
  }
}
