import { create } from 'zustand'
import { devtools } from 'zustand/middleware'

import type {
  ExcelFilterSnapshot,
  ExcelHistoryItem,
  SaveExcelHistoryParams,
} from '@shared/ipc'
import { normalizeHistoryName } from '@shared/historyLimit'
import { useExcelSessionStore } from './excelSessionStore'

interface ExcelHistoryState {
  items: ExcelHistoryItem[]
  loaded: boolean
  loading: boolean
  refreshing: boolean
  error: string | null
  loadingRecordId: string | null
}

interface ExcelHistoryAction {
  load: (silent?: boolean) => Promise<void>
  save: (params: SaveExcelHistoryParams) => Promise<void>
  updateFilter: (id: string, filter: ExcelFilterSnapshot) => Promise<void>
  rename: (id: string, name: string) => Promise<void>
  remove: (id: string) => Promise<void>
  clear: () => Promise<void>
  setLoadingRecord: (id: string | null) => void
  setError: (error: string | null) => void
}

let inFlightLoad: Promise<void> | null = null

export const useExcelHistoryStore = create<
  ExcelHistoryState & ExcelHistoryAction
>()(
  devtools((set, get) => ({
    items: [],
    loaded: false,
    loading: false,
    refreshing: false,
    error: null,
    loadingRecordId: null,

    load: async (silent = false) => {
      if (inFlightLoad) return inFlightLoad

      const useSilent = silent || get().loaded

      set(useSilent ? { refreshing: true } : { loading: true, error: null })

      inFlightLoad = (async () => {
        try {
          const items = await window.electronAPI.listExcelHistory()
          set({ items, loaded: true, error: null })
        } catch (cause) {
          set({ error: (cause as Error)?.message ?? '读取解析历史失败' })
        } finally {
          inFlightLoad = null
          set({ loading: false, refreshing: false })
        }
      })()

      return inFlightLoad
    },

    save: async (params) => {
      try {
        const items = await window.electronAPI.saveExcelHistory(params)
        set({ items, loaded: true, error: null })
      } catch (cause) {
        console.error('保存 Excel 解析历史失败:', cause)
      }
    },

    updateFilter: async (id, filter) => {
      try {
        const updated = await window.electronAPI.updateExcelHistoryFilter(
          id,
          filter,
        )
        if (!updated) return
        set((state) => ({
          items: state.items.map((item) => (item.id === id ? updated : item)),
        }))
      } catch {
        // 筛选快照回写失败静默跳过，不打断查看
      }
    },

    rename: async (id, rawName) => {
      const previous = get().items
      const nextName = normalizeHistoryName(rawName)

      set({
        items: previous.map((item) => {
          if (item.id !== id) return item
          if (nextName) return { ...item, name: nextName }
          const { name: _removed, ...rest } = item
          return rest
        }),
      })
      useExcelSessionStore.getState().setCustomName(id, nextName)

      try {
        const items = await window.electronAPI.renameExcelHistory(id, rawName)
        set({ items, error: null })
      } catch (cause) {
        const prevItem = previous.find((item) => item.id === id)
        useExcelSessionStore.getState().setCustomName(id, prevItem?.name)
        set({
          items: previous,
          error: (cause as Error)?.message ?? '重命名解析历史失败',
        })
      }
    },

    remove: async (id) => {
      const previous = get().items
      set({ items: previous.filter((item) => item.id !== id) })

      try {
        const items = await window.electronAPI.deleteExcelHistory(id)
        set({ items, error: null })
      } catch (cause) {
        set({
          items: previous,
          error: (cause as Error)?.message ?? '删除解析历史失败',
        })
      }
    },

    clear: async () => {
      const previous = get().items
      set({ items: [] })

      try {
        const items = await window.electronAPI.clearExcelHistory()
        set({ items, error: null })
      } catch (cause) {
        set({
          items: previous,
          error: (cause as Error)?.message ?? '清空解析历史失败',
        })
        await get().load(true)
        throw cause
      }
    },

    setLoadingRecord: (loadingRecordId) => set({ loadingRecordId }),
    setError: (error) => set({ error }),
  })),
)
