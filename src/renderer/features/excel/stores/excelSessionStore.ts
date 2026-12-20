import { create } from 'zustand'
import { devtools } from 'zustand/middleware'

import type { ExcelFilterSnapshot } from '@shared/ipc'
import type { ExcelFile } from '../types'
import { parseSheet } from '../pipeline'
import type { ParsedSheet } from '../pipeline'
import { useExcelHistoryStore } from './excelHistoryStore'

const FILTER_SYNC_DEBOUNCE_MS = 400
const EMPTY_SET = new Set<string>()

export interface ExcelSessionDeps {
  onFilterChanged?: (fileId: string, filter: ExcelFilterSnapshot) => void
  debounceMs?: number
}

export interface ExcelSessionState {
  file: ExcelFile | null
  sheetIndex: number
  /** 按 (file, sheetIndex) 缓存的解析结果，筛选与排布切换不再重跑 parseSheet */
  parsedSheet: ParsedSheet | null
  hasProcessStructure: boolean
  lines: Set<string>
  defects: Set<string>
  processes: string[]
  selectedLines: string[]
  selectedDefects: string[]
  selectedProcesses: string[]
  isProcess: boolean
}

export interface ExcelSessionActions {
  /** 新导入工作簿：同步解析首表并默认全选，返回初始筛选快照供历史保存（不触发 updateFilter） */
  openWorkbook: (file: ExcelFile) => ExcelFilterSnapshot
  /** 从历史恢复工作簿：同步解析目标工作表并归一筛选，不触发多余回写 */
  restoreWorkbook: (file: ExcelFile, filter: ExcelFilterSnapshot) => void
  /** 清空工作簿：取消待发筛选同步并使在途异步操作失效 */
  clearWorkbook: () => void
  /** 切换工作表：同步解析新表、默认全选并防抖同步筛选快照 */
  selectSheet: (sheetIndex: number) => void
  setSelectedLines: (lines: string[]) => void
  setSelectedDefects: (defects: string[]) => void
  setSelectedProcesses: (processes: string[]) => void
  selectAllFilters: () => void
  setCustomName: (id: string, name?: string) => void
  setProcessing: (isProcess: boolean) => void
  /** 递增异步操作序号，用于拦截上传/选文件/历史恢复/清空之间的乱序返回 */
  beginOperation: () => number
  isCurrentOperation: (seq: number) => boolean
}

export type ExcelSessionStore = ExcelSessionState & ExcelSessionActions

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index])

const emptySessionState = (): ExcelSessionState => ({
  file: null,
  sheetIndex: 0,
  parsedSheet: null,
  hasProcessStructure: false,
  lines: EMPTY_SET,
  defects: EMPTY_SET,
  processes: [],
  selectedLines: [],
  selectedDefects: [],
  selectedProcesses: [],
  isProcess: false,
})

const parseSheetAt = (
  file: ExcelFile,
  rawIndex: number,
  restored?: ExcelFilterSnapshot,
): {
  sheetIndex: number
  parsedSheet: ParsedSheet | null
  hasProcessStructure: boolean
  lines: Set<string>
  defects: Set<string>
  processes: string[]
  selectedLines: string[]
  selectedDefects: string[]
  selectedProcesses: string[]
} => {
  if (file.sheets.length === 0) {
    return {
      sheetIndex: 0,
      parsedSheet: null,
      hasProcessStructure: false,
      lines: EMPTY_SET,
      defects: EMPTY_SET,
      processes: [],
      selectedLines: [],
      selectedDefects: [],
      selectedProcesses: [],
    }
  }

  const sheetIndex =
    rawIndex >= 0 && rawIndex < file.sheets.length ? rawIndex : 0
  const parsed = parseSheet(file.sheets[sheetIndex])
  const processes = Array.from(
    new Set(parsed.processes.map((item) => item.name)),
  )
  const allLines = Array.from(parsed.lines)
  const allDefects = Array.from(parsed.defects)

  const selectedLines = restored ? [...restored.selectedLines] : allLines
  const selectedDefects = restored ? [...restored.selectedDefects] : allDefects
  const selectedProcesses =
    restored?.selectedProcesses !== undefined
      ? [...restored.selectedProcesses]
      : processes

  return {
    sheetIndex,
    parsedSheet: parsed,
    hasProcessStructure: parsed.processes.length > 0,
    lines: parsed.lines,
    defects: parsed.defects,
    processes,
    selectedLines,
    selectedDefects,
    selectedProcesses,
  }
}

export const createExcelSessionStore = (deps: ExcelSessionDeps = {}) => {
  const debounceMs = deps.debounceMs ?? FILTER_SYNC_DEBOUNCE_MS
  const onFilterChanged =
    deps.onFilterChanged ??
    ((fileId: string, filter: ExcelFilterSnapshot) => {
      void useExcelHistoryStore.getState().updateFilter(fileId, filter)
    })

  let operationSeq = 0
  let syncTimer: ReturnType<typeof setTimeout> | null = null

  const cancelPendingSync = (): void => {
    if (syncTimer !== null) {
      clearTimeout(syncTimer)
      syncTimer = null
    }
  }

  const scheduleSync = (fileId: string, filter: ExcelFilterSnapshot): void => {
    cancelPendingSync()
    if (debounceMs <= 0) {
      onFilterChanged(fileId, filter)
      return
    }
    syncTimer = setTimeout(() => {
      syncTimer = null
      onFilterChanged(fileId, filter)
    }, debounceMs)
  }

  return create<ExcelSessionStore>()(
    devtools((set, get) => ({
      ...emptySessionState(),

      beginOperation: () => {
        operationSeq += 1
        return operationSeq
      },

      isCurrentOperation: (seq) => seq === operationSeq,

      openWorkbook: (file) => {
        cancelPendingSync()
        const parsed = parseSheetAt(file, 0)
        set({
          file,
          ...parsed,
        })
        return {
          sheetIndex: parsed.sheetIndex,
          selectedLines: parsed.selectedLines,
          selectedDefects: parsed.selectedDefects,
          selectedProcesses: parsed.selectedProcesses,
        }
      },

      restoreWorkbook: (file, filter) => {
        cancelPendingSync()
        const parsed = parseSheetAt(file, filter.sheetIndex, filter)
        set({
          file,
          ...parsed,
        })
      },

      clearWorkbook: () => {
        cancelPendingSync()
        operationSeq += 1
        set(emptySessionState())
      },

      selectSheet: (nextIndex) => {
        const state = get()
        if (!state.file || state.sheetIndex === nextIndex) return

        const parsed = parseSheetAt(state.file, nextIndex)
        set(parsed)
        scheduleSync(state.file.id, {
          sheetIndex: parsed.sheetIndex,
          selectedLines: parsed.selectedLines,
          selectedDefects: parsed.selectedDefects,
          selectedProcesses: parsed.selectedProcesses,
        })
      },

      setSelectedLines: (selectedLines) => {
        const state = get()
        if (sameList(state.selectedLines, selectedLines)) return
        set({ selectedLines })
        if (state.file) {
          scheduleSync(state.file.id, {
            sheetIndex: state.sheetIndex,
            selectedLines,
            selectedDefects: state.selectedDefects,
            selectedProcesses: state.selectedProcesses,
          })
        }
      },

      setSelectedDefects: (selectedDefects) => {
        const state = get()
        if (sameList(state.selectedDefects, selectedDefects)) return
        set({ selectedDefects })
        if (state.file) {
          scheduleSync(state.file.id, {
            sheetIndex: state.sheetIndex,
            selectedLines: state.selectedLines,
            selectedDefects,
            selectedProcesses: state.selectedProcesses,
          })
        }
      },

      setSelectedProcesses: (selectedProcesses) => {
        const state = get()
        if (sameList(state.selectedProcesses, selectedProcesses)) return
        set({ selectedProcesses })
        if (state.file) {
          scheduleSync(state.file.id, {
            sheetIndex: state.sheetIndex,
            selectedLines: state.selectedLines,
            selectedDefects: state.selectedDefects,
            selectedProcesses,
          })
        }
      },

      selectAllFilters: () => {
        const state = get()
        const selectedLines = Array.from(state.lines)
        const selectedDefects = Array.from(state.defects)
        const selectedProcesses = [...state.processes]
        set({ selectedLines, selectedDefects, selectedProcesses })
        if (state.file) {
          scheduleSync(state.file.id, {
            sheetIndex: state.sheetIndex,
            selectedLines,
            selectedDefects,
            selectedProcesses,
          })
        }
      },

      setCustomName: (id, name) =>
        set((state) => {
          if (!state.file || state.file.id !== id) return state
          return {
            file: {
              ...state.file,
              customName: name,
            },
          }
        }),

      setProcessing: (isProcess) => set({ isProcess }),
    })),
  )
}

export const useExcelSessionStore = createExcelSessionStore()
