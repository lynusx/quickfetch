import { create } from 'zustand'
import { devtools } from 'zustand/middleware'

import type { ExcelFile, ExcelSheet } from '../types'

interface ExcelState {
  file: ExcelFile | null
  sheet: ExcelSheet | null
  hasProcessStructure: boolean
  isProcess: boolean
}

interface ExcelAction {
  setFile: (file: ExcelFile | null) => void
  setCustomName: (id: string, name?: string) => void
  setSheet: (sheet: ExcelSheet | null, hasProcessStructure?: boolean) => void
  setIsProcess: (isProcess: boolean) => void
}

export const useExcelStore = create<ExcelState & ExcelAction>()(
  devtools((set) => ({
    file: null,
    sheet: null,
    hasProcessStructure: false,
    isProcess: false,
    setFile: (file) =>
      set(
        file
          ? { file }
          : { file: null, sheet: null, hasProcessStructure: false },
      ),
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
    setSheet: (sheet, hasProcessStructure = false) =>
      set({ sheet, hasProcessStructure }),
    setIsProcess: (isProcess) => set({ isProcess }),
  })),
)
