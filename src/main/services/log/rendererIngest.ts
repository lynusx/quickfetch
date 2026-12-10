import type { LogLevel, RendererLogEntry } from '../../../shared/ipc'

/**
 * 渲染层日志接入：字段归一化与每秒限流。
 *
 * 从 `logs.ipc.ts` 闭包下沉至此，使归一化规则与限流窗口可脱离 Electron
 * 通过纯输入输出与注入时钟直接验证。
 */

const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error', 'fatal']
export const DEFAULT_RENDERER_LOG_LIMIT = 100

export const normalizeRendererLogEntry = (
  value: unknown,
): RendererLogEntry | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null

  const record = value as Record<string, unknown>
  const level = LEVELS.includes(record.level as LogLevel)
    ? (record.level as LogLevel)
    : 'warn'
  const scope =
    typeof record.scope === 'string' && record.scope
      ? record.scope.slice(0, 40)
      : 'renderer'
  const event =
    typeof record.event === 'string' && record.event
      ? record.event.slice(0, 60)
      : 'window.error'
  const meta =
    record.meta !== null &&
    typeof record.meta === 'object' &&
    !Array.isArray(record.meta)
      ? (record.meta as Record<string, unknown>)
      : undefined

  return { level, scope, event, meta }
}

export interface RendererLogSink {
  log: (
    level: LogLevel,
    scope: string,
    event: string,
    meta?: Record<string, unknown>,
  ) => void
  warn: (scope: string, event: string, meta?: Record<string, unknown>) => void
}

export interface RendererLogIngestorOptions {
  sink: RendererLogSink
  maxPerSecond?: number
  now?: () => number
}

export const createRendererLogIngestor = ({
  sink,
  maxPerSecond = DEFAULT_RENDERER_LOG_LIMIT,
  now = Date.now,
}: RendererLogIngestorOptions) => {
  let windowStartedAt = now()
  let accepted = 0
  let dropped = 0

  return (value: unknown): boolean => {
    const ts = now()

    if (ts - windowStartedAt >= 1000) {
      if (dropped > 0) {
        sink.warn('renderer', 'renderer.log.rate-limited', { dropped })
      }

      windowStartedAt = ts
      accepted = 0
      dropped = 0
    }

    if (accepted >= maxPerSecond) {
      dropped += 1
      return false
    }

    accepted += 1

    const entry = normalizeRendererLogEntry(value)
    if (!entry) return false

    sink.log(entry.level, entry.scope, entry.event, entry.meta)
    return true
  }
}
