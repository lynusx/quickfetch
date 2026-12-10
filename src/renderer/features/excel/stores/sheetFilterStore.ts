import { create } from 'zustand'
import { devtools } from 'zustand/middleware'

import type { ExcelFilterSnapshot } from '@shared/ipc'

interface SheetFilterState {
  sheetIndex: number
  lines: Set<string>
  defects: Set<string>
  processes: string[]
  selectedLines: string[]
  selectedDefects: string[]
  /** 选中的工序名；null 表示尚未初始化（默认全选） */
  selectedProcesses: string[] | null
}

interface SheetFilterActions {
  selectSheet: (sheetIndex: number) => void
  setLines: (lines: Set<string>) => void
  setDefects: (defects: Set<string>) => void
  setProcesses: (processes: string[]) => void
  setSelectedLines: (lines: string[]) => void
  setSelectedDefects: (defects: string[]) => void
  setSelectedProcesses: (processes: string[]) => void
  restoreFilter: (filter: ExcelFilterSnapshot) => void
  reset: () => void
}

/** 内容相同就不写回，避免解析结果每次重新生成时触发无限重渲染 */
const sameSet = (a: Set<string>, b: Set<string>): boolean =>
  a.size === b.size && [...a].every((item) => b.has(item))

const sameList = (a: string[] | null, b: string[] | null): boolean => {
  if (a === b) return true
  if (!a || !b) return false
  return a.length === b.length && a.every((item, index) => item === b[index])
}

export const useSheetFilterStore = create<
  SheetFilterState & SheetFilterActions
>()(
  devtools((set) => ({
    sheetIndex: 0,
    lines: new Set<string>(),
    defects: new Set<string>(),
    processes: [],
    selectedLines: [],
    selectedDefects: [],
    selectedProcesses: null,
    selectSheet: (sheetIndex) =>
      set((state) =>
        state.sheetIndex === sheetIndex
          ? state
          : {
              sheetIndex,
              lines: new Set<string>(),
              defects: new Set<string>(),
              processes: [],
              selectedLines: [],
              selectedDefects: [],
              selectedProcesses: null,
            },
      ),
    setLines: (lines) =>
      set((state) => (sameSet(state.lines, lines) ? state : { lines })),
    setDefects: (defects) =>
      set((state) => (sameSet(state.defects, defects) ? state : { defects })),
    setProcesses: (processes) =>
      set((state) =>
        sameList(state.processes, processes) ? state : { processes },
      ),
    setSelectedLines: (lines) =>
      set((state) =>
        sameList(state.selectedLines, lines) ? state : { selectedLines: lines },
      ),
    setSelectedDefects: (defects) =>
      set((state) =>
        sameList(state.selectedDefects, defects)
          ? state
          : { selectedDefects: defects },
      ),
    setSelectedProcesses: (processes) =>
      set((state) =>
        sameList(state.selectedProcesses, processes)
          ? state
          : { selectedProcesses: processes },
      ),
    restoreFilter: (filter) =>
      set({
        sheetIndex: filter.sheetIndex,
        lines: new Set<string>(),
        defects: new Set<string>(),
        processes: [],
        selectedLines: [...filter.selectedLines],
        selectedDefects: [...filter.selectedDefects],
        selectedProcesses:
          filter.selectedProcesses !== undefined
            ? [...filter.selectedProcesses]
            : null,
      }),
    reset: () =>
      set({
        sheetIndex: 0,
        lines: new Set<string>(),
        defects: new Set<string>(),
        processes: [],
        selectedLines: [],
        selectedDefects: [],
        selectedProcesses: null,
      }),
  })),
)
