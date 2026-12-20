import { app } from 'electron'
import { join } from 'node:path'

import type {
  ExcelFilterSnapshot,
  ExcelHistoryItem,
  ExcelHistoryRecord,
  SaveExcelHistoryParams,
} from '../../../shared/ipc'
import { normalizeHistoryName } from '../../../shared/historyLimit'
import {
  createFileRecordArchive,
  isSafeArchiveId,
} from '../../utils/recordArchive'

const RECORD_VERSION = 1

interface StoredExcelRecord extends ExcelHistoryRecord {
  version: typeof RECORD_VERSION
}

/**
 * 持久化在 `.summary.json` 中的轻量摘要（见 ADR-0006）：
 * 额外携带 `filter` 与 `sheetNames`，使 `updateFilter` 与 `renameRecord`
 * 仅原子重写 ~1 KB sidecar，无需触碰 10–40 MB 的 `<id>.json` 主载荷。
 */
interface StoredExcelSummary extends ExcelHistoryItem {
  filter?: ExcelFilterSnapshot
  sheetNames?: string[]
}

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

const isStoredSummary = (value: unknown): value is StoredExcelSummary => {
  if (typeof value !== 'object' || value === null) return false

  const item = value as StoredExcelSummary

  return (
    typeof item.id === 'string' &&
    typeof item.fileName === 'string' &&
    typeof item.size === 'string' &&
    typeof item.sheetCount === 'number' &&
    typeof item.activeSheetName === 'string' &&
    typeof item.createdAt === 'number'
  )
}

const toPublicItem = (summary: StoredExcelSummary): ExcelHistoryItem => ({
  id: summary.id,
  fileName: summary.fileName,
  ...(summary.name ? { name: summary.name } : {}),
  size: summary.size,
  sheetCount: summary.sheetCount,
  activeSheetName: summary.activeSheetName,
  createdAt: summary.createdAt,
})

const toStoredSummary = (record: StoredExcelRecord): StoredExcelSummary => {
  const filter = normalizeFilter(record.filter, record.sheets.length)
  const sheetNames = record.sheets.map((sheet) => sheet.name)
  const activeSheetName = sheetNames[filter.sheetIndex] ?? ''

  return {
    id: record.id,
    fileName: record.fileName,
    ...(record.name ? { name: record.name } : {}),
    size: record.size,
    sheetCount: record.sheets.length,
    activeSheetName,
    createdAt: record.createdAt,
    filter,
    sheetNames,
  }
}

export interface ExcelHistoryStore {
  saveRecord: (
    params: SaveExcelHistoryParams,
    limit: number,
  ) => Promise<ExcelHistoryItem[]>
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
  flush: (timeoutMs?: number) => Promise<void>
}

export const createExcelHistoryStore = (dir: string): ExcelHistoryStore => {
  const archive = createFileRecordArchive<
    StoredExcelRecord,
    StoredExcelSummary
  >({
    dir,
    isRecord: isStoredRecord,
    isSummary: isStoredSummary,
    toSummary: toStoredSummary,
  })

  const saveRecord = async (
    params: SaveExcelHistoryParams,
    limit: number,
  ): Promise<ExcelHistoryItem[]> => {
    if (!isSafeArchiveId(params.id)) return listHistory()

    const record: StoredExcelRecord = {
      version: RECORD_VERSION,
      id: params.id,
      fileName: params.fileName,
      size: params.size,
      createdAt: params.createdAt,
      sheets: params.sheets,
      filter: normalizeFilter(params.filter, params.sheets.length),
    }

    await archive.save(record.id, record, toStoredSummary(record))
    const remaining = await archive.trim(limit)
    return remaining.map(toPublicItem)
  }

  const listHistory = async (): Promise<ExcelHistoryItem[]> => {
    const items = await archive.listSummaries()
    return items.map(toPublicItem)
  }

  const readRecord = async (id: string): Promise<ExcelHistoryRecord | null> => {
    const [record, summary] = await Promise.all([
      archive.readRecord(id),
      archive.readSummary(id),
    ])
    if (!record) return null

    // 以轻量 sidecar 中的最新 name / filter 覆盖不可变主载荷（见 ADR-0006）
    const mergedName = summary ? summary.name : record.name
    const mergedFilter = normalizeFilter(
      summary?.filter ?? record.filter,
      record.sheets.length,
    )

    return {
      id: record.id,
      fileName: record.fileName,
      ...(mergedName ? { name: mergedName } : {}),
      size: record.size,
      createdAt: record.createdAt,
      sheets: record.sheets,
      filter: mergedFilter,
    }
  }

  const updateFilter = async (
    id: string,
    filter: ExcelFilterSnapshot,
  ): Promise<ExcelHistoryItem | null> => {
    const updated = await archive.updateSummary(id, (current) => {
      const normalized = normalizeFilter(filter, current.sheetCount)
      const activeSheetName =
        current.sheetNames?.[normalized.sheetIndex] ?? current.activeSheetName
      return {
        ...current,
        activeSheetName,
        filter: normalized,
      }
    })
    return updated ? toPublicItem(updated) : null
  }

  const renameRecord = async (
    id: string,
    rawName: string,
  ): Promise<boolean> => {
    const nextName = normalizeHistoryName(rawName)
    const updated = await archive.updateSummary(id, (current) => {
      const next: StoredExcelSummary = { ...current }
      if (nextName) {
        next.name = nextName
      } else {
        delete next.name
      }
      return next
    })
    return updated !== null
  }

  const trimRecords = async (limit: number): Promise<void> => {
    await archive.trim(limit)
  }

  return {
    saveRecord,
    listHistory,
    readRecord,
    updateFilter,
    renameRecord,
    deleteRecord: (id) => archive.remove(id),
    clearRecords: () => archive.clear(),
    trimRecords,
    flush: (timeoutMs) => archive.flush(timeoutMs),
  }
}

let excelHistoryStore: ExcelHistoryStore | null = null

export const getExcelHistoryStore = (): ExcelHistoryStore =>
  (excelHistoryStore ??= createExcelHistoryStore(
    join(app.getPath('userData'), 'history', 'excel'),
  ))
