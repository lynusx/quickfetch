import { app } from 'electron'
import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

import type {
  ExcelFilterSnapshot,
  ExcelHistoryItem,
  ExcelHistoryRecord,
  SaveExcelHistoryParams,
} from '../../../shared/ipc'
import {
  normalizeHistoryLimit,
  normalizeHistoryName,
} from '../../../shared/historyLimit'
import { cleanupTempFiles, writeFileAtomic } from '../../utils/atomicWrite'
import { toFsPath } from '../../utils/pathx'

const RECORD_VERSION = 1

interface StoredExcelRecord extends ExcelHistoryRecord {
  version: typeof RECORD_VERSION
}

const isSafeId = (id: string): boolean =>
  id.length > 0 && !/[\\/]/.test(id) && !id.includes('..')

const normalizeFilter = (
  raw: unknown,
  sheetCount: number,
): ExcelFilterSnapshot => {
  const source =
    raw !== null && typeof raw === 'object'
      ? (raw as Partial<ExcelFilterSnapshot>)
      : {}
  const rawIndex =
    typeof source.sheetIndex === 'number' && Number.isFinite(source.sheetIndex)
      ? Math.floor(source.sheetIndex)
      : 0
  const maxIndex = Math.max(0, sheetCount - 1)
  const sheetIndex = Math.min(maxIndex, Math.max(0, rawIndex))

  const selectedLines = Array.isArray(source.selectedLines)
    ? source.selectedLines.filter(
        (item): item is string => typeof item === 'string',
      )
    : []
  const selectedDefects = Array.isArray(source.selectedDefects)
    ? source.selectedDefects.filter(
        (item): item is string => typeof item === 'string',
      )
    : []
  const selectedProcesses = Array.isArray(source.selectedProcesses)
    ? source.selectedProcesses.filter(
        (item): item is string => typeof item === 'string',
      )
    : undefined

  return selectedProcesses !== undefined
    ? { sheetIndex, selectedLines, selectedDefects, selectedProcesses }
    : { sheetIndex, selectedLines, selectedDefects }
}

const isStoredRecord = (value: unknown): value is StoredExcelRecord => {
  if (typeof value !== 'object' || value === null) return false

  const record = value as StoredExcelRecord

  return (
    record.version === RECORD_VERSION &&
    typeof record.id === 'string' &&
    typeof record.fileName === 'string' &&
    typeof record.size === 'string' &&
    typeof record.createdAt === 'number' &&
    Array.isArray(record.sheets)
  )
}

const isHistoryItem = (value: unknown): value is ExcelHistoryItem => {
  if (typeof value !== 'object' || value === null) return false

  const item = value as ExcelHistoryItem

  return (
    typeof item.id === 'string' &&
    typeof item.fileName === 'string' &&
    typeof item.size === 'string' &&
    typeof item.sheetCount === 'number' &&
    typeof item.activeSheetName === 'string' &&
    typeof item.createdAt === 'number'
  )
}

const toItem = (record: StoredExcelRecord): ExcelHistoryItem => {
  const safeIndex = Math.min(
    Math.max(0, record.sheets.length - 1),
    Math.max(0, record.filter.sheetIndex),
  )
  const activeSheetName = record.sheets[safeIndex]?.name ?? ''

  return {
    id: record.id,
    fileName: record.fileName,
    ...(record.name ? { name: record.name } : {}),
    size: record.size,
    sheetCount: record.sheets.length,
    activeSheetName,
    createdAt: record.createdAt,
  }
}

const toPublicRecord = (record: StoredExcelRecord): ExcelHistoryRecord => ({
  id: record.id,
  fileName: record.fileName,
  ...(record.name ? { name: record.name } : {}),
  size: record.size,
  createdAt: record.createdAt,
  sheets: record.sheets,
  filter: normalizeFilter(record.filter, record.sheets.length),
})

export interface ExcelHistoryStore {
  saveRecord: (params: SaveExcelHistoryParams, limit: number) => Promise<void>
  listHistory: () => Promise<ExcelHistoryItem[]>
  readRecord: (id: string) => Promise<ExcelHistoryRecord | null>
  updateFilter: (
    id: string,
    filter: ExcelFilterSnapshot,
  ) => Promise<ExcelHistoryItem | null>
  renameRecord: (id: string, name: string) => Promise<boolean>
  deleteRecord: (id: string) => Promise<void>
  clearRecords: () => Promise<void>
  trimRecords: (limit: number) => Promise<void>
}

export const createExcelHistoryStore = (dir: string): ExcelHistoryStore => {
  const recordPath = (id: string): string => join(dir, `${id}.json`)
  const summaryPath = (id: string): string => `${recordPath(id)}.summary.json`

  const ensureDir = async (): Promise<void> => {
    await mkdir(dir, { recursive: true })
  }

  const cleanupStaleTemps = (): Promise<void> =>
    cleanupTempFiles(dir, { minAgeMs: 60 * 60 * 1000 })

  const readStoredRecord = async (
    id: string,
  ): Promise<StoredExcelRecord | null> => {
    if (!isSafeId(id)) return null
    try {
      const raw = await readFile(toFsPath(recordPath(id)), 'utf-8')
      const parsed: unknown = JSON.parse(raw)
      if (!isStoredRecord(parsed)) return null
      return {
        ...parsed,
        filter: normalizeFilter(parsed.filter, parsed.sheets.length),
      }
    } catch {
      return null
    }
  }

  const readSummary = async (id: string): Promise<ExcelHistoryItem | null> => {
    if (!isSafeId(id)) return null
    try {
      const raw = await readFile(toFsPath(summaryPath(id)), 'utf-8')
      const parsed: unknown = JSON.parse(raw)
      return isHistoryItem(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  const writeSummarySafe = async (record: StoredExcelRecord): Promise<void> => {
    try {
      await writeFileAtomic(
        summaryPath(record.id),
        JSON.stringify(toItem(record)),
      )
    } catch {
      // 列表回落到完整记录
    }
  }

  const deleteRecord = async (id: string): Promise<void> => {
    if (!isSafeId(id)) return
    await rm(toFsPath(recordPath(id)), { force: true })
    await rm(toFsPath(summaryPath(id)), { force: true })
    await cleanupTempFiles(dir, { prefix: `${id}.json.` })
  }

  const listHistory = async (): Promise<ExcelHistoryItem[]> => {
    await cleanupStaleTemps()

    let names: string[]
    try {
      names = await readdir(toFsPath(dir))
    } catch {
      return []
    }

    const items: ExcelHistoryItem[] = []

    for (const name of names) {
      if (!name.endsWith('.json') || name.endsWith('.summary.json')) continue

      const id = name.slice(0, -5)
      const summary = await readSummary(id)
      if (summary) {
        items.push(summary)
        continue
      }

      const record = await readStoredRecord(id)
      if (record) items.push(toItem(record))
    }

    items.sort((a, b) => b.createdAt - a.createdAt)
    return items
  }

  const trimRecords = async (limit: number): Promise<void> => {
    const items = await listHistory()
    const overflow = items.slice(normalizeHistoryLimit(limit))
    await Promise.all(overflow.map((item) => deleteRecord(item.id)))
  }

  const saveRecord = async (
    params: SaveExcelHistoryParams,
    limit: number,
  ): Promise<void> => {
    if (!isSafeId(params.id)) return

    const record: StoredExcelRecord = {
      version: RECORD_VERSION,
      id: params.id,
      fileName: params.fileName,
      size: params.size,
      createdAt: params.createdAt,
      sheets: params.sheets,
      filter: normalizeFilter(params.filter, params.sheets.length),
    }

    await ensureDir()
    await writeFileAtomic(recordPath(record.id), JSON.stringify(record))
    await writeSummarySafe(record)
    await trimRecords(limit)
  }

  const readRecord = async (id: string): Promise<ExcelHistoryRecord | null> => {
    const record = await readStoredRecord(id)
    return record ? toPublicRecord(record) : null
  }

  const updateFilter = async (
    id: string,
    filter: ExcelFilterSnapshot,
  ): Promise<ExcelHistoryItem | null> => {
    const existing = await readStoredRecord(id)
    if (!existing) return null

    const updated: StoredExcelRecord = {
      ...existing,
      filter: normalizeFilter(filter, existing.sheets.length),
    }

    await writeFileAtomic(recordPath(id), JSON.stringify(updated))
    await writeSummarySafe(updated)
    return toItem(updated)
  }

  const renameRecord = async (
    id: string,
    rawName: string,
  ): Promise<boolean> => {
    const existing = await readStoredRecord(id)
    if (!existing) return false

    const nextName = normalizeHistoryName(rawName)
    const updated: StoredExcelRecord = { ...existing }
    if (nextName) {
      updated.name = nextName
    } else {
      delete updated.name
    }

    await writeFileAtomic(recordPath(id), JSON.stringify(updated))
    await writeSummarySafe(updated)
    return true
  }

  const clearRecords = async (): Promise<void> => {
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
  }

  return {
    saveRecord,
    listHistory,
    readRecord,
    updateFilter,
    renameRecord,
    deleteRecord,
    clearRecords,
    trimRecords,
  }
}

let excelHistoryStore: ExcelHistoryStore | null = null

export const getExcelHistoryStore = (): ExcelHistoryStore =>
  (excelHistoryStore ??= createExcelHistoryStore(
    join(app.getPath('userData'), 'history', 'excel'),
  ))
