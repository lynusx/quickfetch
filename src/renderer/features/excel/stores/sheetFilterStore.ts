import { create } from 'zustand'
import { devtools } from 'zustand/middleware'

import {
  DEFAULT_HORIZONTAL_GROUP_SIZE,
  DEFAULT_VERTICAL_GROUP_SIZE,
} from '../pipeline'
import type { LayoutDirection } from '../pipeline'

const MIN_GROUP_SIZE = 1
const MAX_GROUP_SIZE = 20

const clampGroupSize = (size: number): number =>
  Math.min(MAX_GROUP_SIZE, Math.max(MIN_GROUP_SIZE, Math.floor(size)))

interface SheetFilterState {
  sheetIndex: number
  lines: Set<string>
  defects: Set<string>
  selectedLines: string[]
  selectedDefects: string[]
  layoutDirection: LayoutDirection
  layoutGroupSize: number
}

interface SheetFilterActions {
  selectSheet: (sheetIndex: number) => void
  setLines: (lines: Set<string>) => void
  setDefects: (defects: Set<string>) => void
  setSelectedLines: (lines: string[]) => void
  setSelectedDefects: (defects: string[]) => void
  setLayoutDirection: (direction: LayoutDirection) => void
  setLayoutGroupSize: (size: number) => void
  reset: () => void
}

/** 内容相同就不写回，避免解析结果每次重新生成时触发无限重渲染 */
const sameSet = (a: Set<string>, b: Set<string>): boolean =>
  a.size === b.size && [...a].every((item) => b.has(item))

const sameList = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index])

export const useSheetFilterStore = create<
  SheetFilterState & SheetFilterActions
>()(
  devtools((set) => ({
    sheetIndex: 0,
    lines: new Set<string>(),
    defects: new Set<string>(),
    selectedLines: [],
    selectedDefects: [],
    layoutDirection: 'vertical',
    layoutGroupSize: DEFAULT_VERTICAL_GROUP_SIZE,
    selectSheet: (sheetIndex) =>
      set((state) =>
        state.sheetIndex === sheetIndex
          ? state
          : {
              sheetIndex,
              lines: new Set<string>(),
              defects: new Set<string>(),
              selectedLines: [],
              selectedDefects: [],
            },
      ),
    setLines: (lines) =>
      set((state) => (sameSet(state.lines, lines) ? state : { lines })),
    setDefects: (defects) =>
      set((state) => (sameSet(state.defects, defects) ? state : { defects })),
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
    setLayoutDirection: (direction) =>
      set((state) => {
        if (state.layoutDirection === direction) return state
        return {
          layoutDirection: direction,
          layoutGroupSize:
            direction === 'horizontal'
              ? DEFAULT_HORIZONTAL_GROUP_SIZE
              : DEFAULT_VERTICAL_GROUP_SIZE,
        }
      }),
    setLayoutGroupSize: (size) =>
      set((state) => {
        if (!Number.isFinite(size)) return state
        const next = clampGroupSize(size)
        return state.layoutGroupSize === next
          ? state
          : { layoutGroupSize: next }
      }),
    // 换文件时清空工作表筛选，保留用户当前的排列设置
    reset: () =>
      set({
        sheetIndex: 0,
        lines: new Set<string>(),
        defects: new Set<string>(),
        selectedLines: [],
        selectedDefects: [],
      }),
  })),
)
