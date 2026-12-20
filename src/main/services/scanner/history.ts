import type {
  ScanBranch,
  ScanCategory,
  ScanHistoryItem,
  ScanTask,
  ScanTaskParams,
  ScanTaskStatus,
  ScannedImage,
} from '../../../shared/ipc'
import { isSettledScanStatus } from '../../../shared/ipc'
import { normalizeScanCategory } from '../../../shared/scanCategories'
import {
  normalizeHistoryName,
  PREVIEW_LIMIT,
} from '../../../shared/historyLimit'
import { createFileRecordArchive } from '../../utils/recordArchive'

/** 单条历史的结果文件格式版本 */
const RECORD_VERSION = 1

interface HistoryRecord {
  version: typeof RECORD_VERSION
  id: string
  /** 用户自定义名称；省略时界面展示自动参数摘要 */
  name?: string
  status: ScanTaskStatus
  params: ScanTaskParams
  branches: ScanBranch[]
  /**
   * 全量图片路径，恢复历史与再次复制都靠它。
   * `machine` 是后加的：老记录没有，复制时由 machineOf 回落到 path 第 0 段。
   */
  images: {
    path: string
    absolutePath: string
    name: string
    ext?: string
    size?: number
    mtimeMs?: number
    machine?: string
  }[]
  progress: ScanTask['progress']
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
  /** 已扣除暂停时长的净耗时；老历史缺失时回落到 finishedAt - startedAt */
  elapsedMs?: number
}

const resolveElapsedMs = (record: HistoryRecord): number => {
  if (
    typeof record.elapsedMs === 'number' &&
    Number.isFinite(record.elapsedMs)
  ) {
    return Math.max(0, record.elapsedMs)
  }
  return Math.max(
    0,
    (record.finishedAt ?? record.createdAt) -
      (record.startedAt ?? record.createdAt),
  )
}

const isRecord = (value: unknown): value is HistoryRecord => {
  if (typeof value !== 'object' || value === null) return false

  const record = value as HistoryRecord

  return (
    record.version === RECORD_VERSION &&
    typeof record.id === 'string' &&
    Array.isArray(record.images) &&
    Array.isArray(record.branches) &&
    typeof record.params === 'object'
  )
}

/** 任务已经跑完的三种终态，其余状态都算「中途」 */
const isSettled = (status: ScanTaskStatus): boolean =>
  isSettledScanStatus(status)

const isHistoryItem = (value: unknown): value is ScanHistoryItem => {
  if (typeof value !== 'object' || value === null) return false

  const item = value as ScanHistoryItem

  return (
    typeof item.id === 'string' &&
    typeof item.params === 'object' &&
    item.params !== null &&
    typeof item.createdAt === 'number'
  )
}

const toItem = (record: HistoryRecord): ScanHistoryItem => ({
  id: record.id,
  ...(record.name ? { name: record.name } : {}),
  status: record.status,
  params: record.params,
  // 既有记录可能没有 category，它们全是 EL 扫出来的，统一在这里补齐
  category: normalizeScanCategory(record.params.category),
  totalImages: record.images.length,
  hitMachines: record.branches.filter((branch) => branch.images > 0).length,
  machineCount: record.branches.length,
  elapsedMs: resolveElapsedMs(record),
  createdAt: record.createdAt,
  finishedAt: record.finishedAt,
  diagnosed: record.branches.some((branch) => branch.status !== 'skipped'),
  restorable: true,
})

/** 把历史记录还原成任务快照，字段与在线任务一致，前端不必区分两套结构 */
export const toTask = (record: HistoryRecord): ScanTask => ({
  id: record.id,
  status: record.status,
  // 历史读取入口补齐 category，恢复出来的任务与实时任务结构一致
  params: {
    ...record.params,
    category: normalizeScanCategory(record.params.category),
  },
  progress: record.progress,
  branches: record.branches,
  pauseReason: null,
  error: null,
  createdAt: record.createdAt,
  startedAt: record.startedAt,
  finishedAt: record.finishedAt,
  totalImages: record.images.length,
  preview: record.images.slice(0, PREVIEW_LIMIT),
  elapsedMs: resolveElapsedMs(record),
})

export interface HistoryStore {
  /** 是否真的写了盘；未到终态或没有可存内容时返回 false */
  saveRecord: (
    task: ScanTask,
    images: ScannedImage[],
    options?: { interrupted?: boolean },
  ) => Promise<boolean>
  listRecords: () => Promise<HistoryRecord[]>
  listHistory: () => Promise<ScanHistoryItem[]>
  readRecord: (id: string) => Promise<HistoryRecord | null>
  renameRecord: (id: string, name: string) => Promise<boolean>
  deleteRecord: (id: string) => Promise<void>
  clearRecords: (category?: ScanCategory) => Promise<void>
  trimRecords: (limit: number) => Promise<void>
}

/**
 * 扫描历史文件 store（基于统一 `FileRecordArchive` 内核）。
 *
 * 目录由调用方注入：生产用 userData/history/scan，测试用临时目录。
 * 记录是否值得落盘属于本 store 的策略，registry 与 archive 只负责调用。
 */
export const createHistoryStore = (dir: string): HistoryStore => {
  const archive = createFileRecordArchive<HistoryRecord, ScanHistoryItem>({
    dir,
    isRecord,
    isSummary: isHistoryItem,
    toSummary: toItem,
  })

  const saveRecord = async (
    task: ScanTask,
    images: ScannedImage[],
    options?: { interrupted?: boolean },
  ): Promise<boolean> => {
    const interrupted = options?.interrupted === true && !isSettled(task.status)

    if (!interrupted) {
      if (task.status === 'pending' || task.status === 'running') return false
      if (task.status === 'paused') return false
    }

    const diagnosed = task.branches.some(
      (branch) => branch.status !== 'skipped' && branch.status !== 'scanning',
    )

    if (!images.length && !diagnosed && !interrupted) return false

    // 落盘时把仍处于 scanning 的分支收敛为 skipped，避免恢复历史时一直转圈
    const branches = task.branches.map((branch) =>
      branch.status === 'scanning'
        ? { ...branch, status: 'skipped' as const }
        : branch,
    )

    const record: HistoryRecord = {
      version: RECORD_VERSION,
      id: task.id,
      status: interrupted ? 'interrupted' : task.status,
      params: task.params,
      branches,
      images: images.map((image) => ({
        path: image.path,
        absolutePath: image.absolutePath,
        name: image.name,
        ...(image.ext !== undefined ? { ext: image.ext } : {}),
        ...(image.size !== undefined ? { size: image.size } : {}),
        ...(image.mtimeMs !== undefined ? { mtimeMs: image.mtimeMs } : {}),
        machine: image.machine,
      })),
      progress: task.progress,
      createdAt: task.createdAt,
      startedAt: task.startedAt,
      finishedAt: task.finishedAt ?? (interrupted ? Date.now() : null),
      elapsedMs: Math.max(0, task.elapsedMs),
    }

    await archive.save(record.id, record)
    return true
  }

  const listRecords = async (): Promise<HistoryRecord[]> => {
    const records = await archive.listRecords()
    records.sort(
      (a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id),
    )
    return records
  }

  const listHistory = async (): Promise<ScanHistoryItem[]> => {
    const items = await archive.listSummaries()
    return items.map((item) => ({
      ...item,
      category: normalizeScanCategory(item.category ?? item.params.category),
    }))
  }

  const readRecord = async (id: string): Promise<HistoryRecord | null> => {
    const [record, summary] = await Promise.all([
      archive.readRecord(id),
      archive.readSummary(id),
    ])
    if (!record) return null
    if (!summary) return record

    // 合并轻量 sidecar 中的最新自定义名称（ADR-0006）
    const merged: HistoryRecord = { ...record }
    if (summary.name) {
      merged.name = summary.name
    } else {
      delete merged.name
    }
    return merged
  }

  const renameRecord = async (
    id: string,
    rawName: string,
  ): Promise<boolean> => {
    const nextName = normalizeHistoryName(rawName)
    const updated = await archive.updateSummary(id, (current) => {
      const next: ScanHistoryItem = { ...current }
      if (nextName) {
        next.name = nextName
      } else {
        delete next.name
      }
      return next
    })
    return updated !== null
  }

  const clearRecords = async (category?: ScanCategory): Promise<void> => {
    if (category) {
      const items = await listHistory()
      const targets = items.filter((item) => item.category === category)
      await Promise.all(targets.map((item) => archive.remove(item.id)))
      return
    }

    await archive.clear()
  }

  const trimRecords = async (limit: number): Promise<void> => {
    await archive.trim(limit)
  }

  return {
    saveRecord,
    listRecords,
    listHistory,
    readRecord,
    renameRecord,
    deleteRecord: (id) => archive.remove(id),
    clearRecords,
    trimRecords,
  }
}
