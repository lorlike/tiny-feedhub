import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLogger, parseLogLevel } from '../src/logger'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('createLogger', () => {
  it('打印对象而不是 JSON 字符串（Workers Logs 才能建索引）', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    createLogger({ route: 'hackernews/best' }, 'info').info({ cache: 'miss', status: 200 })

    expect(log).toHaveBeenCalledTimes(1)
    const event = log.mock.calls[0]![0] as Record<string, unknown>
    expect(typeof event).toBe('object')
    expect(event).toMatchObject({ level: 'info', route: 'hackernews/best', cache: 'miss', status: 200 })
    expect(event.time).toEqual(expect.any(String))
  })

  it('time 字段固定输出 GMT+8（保留 +08:00 偏移，不丢时区）', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-04T13:53:14.253Z'))
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)

    createLogger({}, 'info').info({ cache: 'hit' })

    expect(log.mock.calls[0]![0]).toMatchObject({ time: '2026-12-04T21:53:14.253+08:00' })
    // ISO 8601 可直接被 new Date() 解析回同一时刻
    const event = log.mock.calls[0]![0] as { time: string }
    expect(new Date(event.time).toISOString()).toBe('2026-12-04T13:53:14.253Z')
  })

  it('字段扁平展开，嵌套 base 与 fields 后字段可覆盖', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    createLogger({ route: 'a', status: 1 }, 'info').info({ status: 2 })

    expect(log.mock.calls[0]![0]).toMatchObject({ route: 'a', status: 2 })
  })

  it('silent 时零输出（含 error 级别）', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const log = createLogger({}, 'silent')
    log.error({ status: 500 })
    expect(error).not.toHaveBeenCalled()
  })

  it('按级别阈值放行：warn 抑制 info，error 仍可用', () => {
    const info = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const log = createLogger({}, 'warn')

    log.info({ cache: 'hit' })
    log.warn({ status: 429 })
    log.error({ status: 502 })

    expect(info).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('Error 走 console.error 并保留 stack 字段（放在对象里的 Error 会被序列化成 {}）', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const cause = new Error('boom')
    createLogger({ code: 'internal_error' }, 'error').error({
      message: cause.message,
      stack: cause.stack,
    })

    expect(error.mock.calls[0]![0]).toMatchObject({ code: 'internal_error', message: 'boom' })
    expect((error.mock.calls[0]![0] as Record<string, unknown>).stack).toContain('boom')
  })
})

describe('parseLogLevel', () => {
  it('未设置/非法值回落到 silent', () => {
    expect(parseLogLevel(undefined)).toBe('silent')
    expect(parseLogLevel('')).toBe('silent')
    expect(parseLogLevel('verbose')).toBe('silent')
  })

  it('大小写与空白不敏感', () => {
    expect(parseLogLevel('  INFO ')).toBe('info')
    expect(parseLogLevel('Warn')).toBe('warn')
  })
})
