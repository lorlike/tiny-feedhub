import type { LogFields, Logger } from './types'

/**
 * 日志级别；`silent` 关闭所有输出。
 *
 * 由 `LOG_LEVEL` 环境变量控制（host 适配层传入）：
 * - 未设置 / `silent` → 静默（生产默认：Workers 日志台里不会有任何输出）
 * - `info` / `warn` / `error` → 本地开发用，只输出该级别及以上
 */
export type LogLevel = 'silent' | 'info' | 'warn' | 'error'

const LEVELS: LogLevel[] = ['silent', 'info', 'warn', 'error']

export function parseLogLevel(raw: string | undefined): LogLevel {
  const value = raw?.trim().toLowerCase()
  return LEVELS.includes(value as LogLevel) ? (value as LogLevel) : 'silent'
}

/** 级别阈值比较：error > warn > info */
function isEnabled(current: LogLevel, level: Exclude<LogLevel, 'silent'>): boolean {
  return LEVELS.indexOf(current) >= LEVELS.indexOf(level)
}

export function createLogger(base: LogFields = {}, level: LogLevel = 'silent'): Logger {
  const emit = (target: Exclude<LogLevel, 'silent'>, fields: LogFields) => {
    if (!isEnabled(level, target)) return
    const line = JSON.stringify({ level: target, time: new Date().toISOString(), ...base, ...fields })
    if (target === 'error') console.error(line)
    else if (target === 'warn') console.warn(line)
    else console.log(line)
  }

  return {
    info: (fields) => emit('info', fields),
    warn: (fields) => emit('warn', fields),
    error: (fields) => emit('error', fields),
  }
}
