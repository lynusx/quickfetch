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
    setSheet: (sheet, hasProcessStructure = false) =>
      set({ sheet, hasProcessStructure }),
    setIsProcess: (isProcess) => set({ isProcess }),
  })),
)
