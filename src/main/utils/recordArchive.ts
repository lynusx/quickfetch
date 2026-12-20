import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { normalizeHistoryLimit } from '../../shared/historyLimit'
import { cleanupTempFiles, writeFileAtomic } from './atomicWrite'
import { createLimiter } from './limiter'
import { toFsPath } from './pathx'

const LIST_READ_CONCURRENCY = 8
const STALE_TEMP_CLEANUP_INTERVAL_MS = 10 * 60 * 1000
const STALE_TEMP_MIN_AGE_MS = 60 * 60 * 1000

export const isSafeArchiveId = (id: string): boolean =>
  id.length > 0 && !/[\\/]/.test(id) && !id.includes('..')

export interface FileRecordArchiveOptions<
  TRecord,
  TSummary extends { id: string; createdAt: number },
> {
  dir: string
  isRecord: (value: unknown) => value is TRecord
  isSummary: (value: unknown) => value is TSummary
  toSummary: (record: TRecord) => TSummary
}

export interface FileRecordArchive<
  TRecord,
  TSummary extends { id: string; createdAt: number },
> {
  save: (id: string, record: TRecord, summary?: TSummary) => Promise<void>
  readRecord: (id: string) => Promise<TRecord | null>
  readSummary: (id: string) => Promise<TSummary | null>
  /** 在串行写锁内仅更新轻量 `.summary.json` sidecar（见 ADR-0006） */
  updateSummary: (
    id: string,
    updater: (current: TSummary) => TSummary,
  ) => Promise<TSummary | null>
  listSummaries: () => Promise<TSummary[]>
  listRecords: () => Promise<TRecord[]>
  remove: (id: string) => Promise<void>
  clear: () => Promise<void>
  trim: (limit: number) => Promise<TSummary[]>
  flush: (timeoutMs?: number) => Promise<void>
}

/**
 * 统一的历史文件归档内核（扫描历史与 Excel 解析历史共用）：
 * - `isSafeArchiveId` 路径穿越防护；
 * - 串行写队列（防止并发重命名、筛选更新与裁剪互相覆盖）；
 * - 不可变主载荷 `<id>.json` + 可变轻量 `.summary.json` sidecar（ADR-0006）；
 * - 有界并发读取摘要列表与节流清理过期 `.tmp`；
 * - `flush()` 等待在途写盘收尾。
 */
export const createFileRecordArchive = <
  TRecord,
  TSummary extends { id: string; createdAt: number },
>({
  dir,
  isRecord,
  isSummary,
  toSummary,
}: FileRecordArchiveOptions<TRecord, TSummary>): FileRecordArchive<
  TRecord,
  TSummary
> => {
  const recordPath = (id: string): string => join(dir, `${id}.json`)
  const summaryPath = (id: string): string => `${recordPath(id)}.summary.json`

  let writeTail: Promise<void> = Promise.resolve()
  let lastTempCleanupAt = 0

  const withWriteLock = <T>(work: () => Promise<T>): Promise<T> => {
    const run = writeTail.then(work, work)
    writeTail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  const ensureDir = async (): Promise<void> => {
    await mkdir(dir, { recursive: true })
  }

  const maybeCleanupStaleTemps = async (): Promise<void> => {
    const now = Date.now()
    if (now - lastTempCleanupAt < STALE_TEMP_CLEANUP_INTERVAL_MS) return
    lastTempCleanupAt = now
    await cleanupTempFiles(dir, { minAgeMs: STALE_TEMP_MIN_AGE_MS })
  }

  const readRecordRaw = async (id: string): Promise<TRecord | null> => {
    if (!isSafeArchiveId(id)) return null
    try {
      const raw = await readFile(toFsPath(recordPath(id)), 'utf-8')
      const parsed: unknown = JSON.parse(raw)
      return isRecord(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  const readSummaryRaw = async (id: string): Promise<TSummary | null> => {
    if (!isSafeArchiveId(id)) return null
    try {
      const raw = await readFile(toFsPath(summaryPath(id)), 'utf-8')
      const parsed: unknown = JSON.parse(raw)
      return isSummary(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  const writeSummarySafe = async (
    id: string,
    summary: TSummary,
  ): Promise<void> => {
    try {
      await writeFileAtomic(summaryPath(id), JSON.stringify(summary))
    } catch {
      // 摘要写失败不阻断主记录，列表读取时会自动回落到完整记录
    }
  }

  const removeUnlocked = async (id: string): Promise<void> => {
    if (!isSafeArchiveId(id)) return
    await rm(toFsPath(recordPath(id)), { force: true })
    await rm(toFsPath(summaryPath(id)), { force: true })
    await cleanupTempFiles(dir, { prefix: `${id}.json.` })
  }

  const listIds = async (): Promise<string[]> => {
    await maybeCleanupStaleTemps()
    let names: string[]
    try {
      names = await readdir(toFsPath(dir))
    } catch {
      return []
    }

    return names
      .filter(
        (name) => name.endsWith('.json') && !name.endsWith('.summary.json'),
      )
      .map((name) => name.slice(0, -5))
      .filter(isSafeArchiveId)
  }

  const listSummaries = async (): Promise<TSummary[]> => {
    const ids = await listIds()
    if (ids.length === 0) return []

    const limiter = createLimiter(LIST_READ_CONCURRENCY)
    const items: TSummary[] = []
    await Promise.all(
      ids.map((id) =>
        limiter(async () => {
          const summary = await readSummaryRaw(id)
          if (summary) {
            items.push(summary)
            return
          }
          const record = await readRecordRaw(id)
          if (record) items.push(toSummary(record))
        }),
      ),
    )

    items.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
    return items
  }

  const listRecords = async (): Promise<TRecord[]> => {
    const ids = await listIds()
    if (ids.length === 0) return []

    const limiter = createLimiter(LIST_READ_CONCURRENCY)
    const items: TRecord[] = []
    await Promise.all(
      ids.map((id) =>
        limiter(async () => {
          const record = await readRecordRaw(id)
          if (record) items.push(record)
        }),
      ),
    )
    return items
  }

  const save = (
    id: string,
    record: TRecord,
    summary?: TSummary,
  ): Promise<void> =>
    withWriteLock(async () => {
      if (!isSafeArchiveId(id)) return
      await ensureDir()
      await writeFileAtomic(recordPath(id), JSON.stringify(record))
      await writeSummarySafe(id, summary ?? toSummary(record))
    })

  const updateSummary = (
    id: string,
    updater: (current: TSummary) => TSummary,
  ): Promise<TSummary | null> =>
    withWriteLock(async () => {
      if (!isSafeArchiveId(id)) return null

      let current = await readSummaryRaw(id)
      if (!current) {
        const record = await readRecordRaw(id)
        if (!record) return null
        current = toSummary(record)
      }

      const next = updater(current)
      await ensureDir()
      await writeFileAtomic(summaryPath(id), JSON.stringify(next))
      return next
    })

  const remove = (id: string): Promise<void> =>
    withWriteLock(() => removeUnlocked(id))

  const clear = (): Promise<void> =>
    withWriteLock(async () => {
      let names: string[]
      try {
        names = await readdir(toFsPath(dir))
      } catch {
        return
      }

      await Promise.all(
        names
          .filter((name) => name.endsWith('.json') || name.endsWith('.tmp'))
          .map((name) => rm(toFsPath(join(dir, name)), { force: true })),
      )
    })

  const trim = (limit: number): Promise<TSummary[]> =>
    withWriteLock(async () => {
      const keep = normalizeHistoryLimit(limit)
      const items = await listSummaries()
      const overflow = items.slice(keep)
      if (overflow.length > 0) {
        await Promise.all(overflow.map((item) => removeUnlocked(item.id)))
      }
      return items.slice(0, keep)
    })

  const flush = async (timeoutMs = 3000): Promise<void> => {
    const timeout = new Promise<void>((resolve) => {
      setTimeout(resolve, timeoutMs)
    })
    await Promise.race([writeTail, timeout])
  }

  return {
    save,
    readRecord: readRecordRaw,
    readSummary: readSummaryRaw,
    updateSummary,
    listSummaries,
    listRecords,
    remove,
    clear,
    trim,
    flush,
  }
}
