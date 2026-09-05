import type { LogFields, Logger } from './types'

export function createLogger(base: LogFields = {}): Logger {
  const emit = (level: 'info' | 'warn' | 'error', fields: LogFields) => {
    const line = JSON.stringify({ level, time: new Date().toISOString(), ...base, ...fields })
    if (level === 'error') console.error(line)
    else if (level === 'warn') console.warn(line)
    else console.log(line)
  }

  return {
    info: (fields) => emit('info', fields),
    warn: (fields) => emit('warn', fields),
    error: (fields) => emit('error', fields),
  }
}
