import { dialog, shell } from 'electron'

import type {
  ExcelFilterSnapshot,
  ExcelHistoryItem,
  SaveExcelHistoryParams,
} from '../../shared/ipc'
import { DEFAULT_HISTORY_LIMIT } from '../../shared/historyLimit'
import { getExcelHistoryStore } from '../services/excel'
import { readSettings, saveExcelHistoryLimit } from '../services/settings'
import { writeFileAtomic } from '../utils/atomicWrite'
import { handle } from './handle'
import { getParentWindow } from './window'

export const registerExcelIpc = (): void => {
  handle(
    'saveExcel',
    async (
      event,
      params: { defaultName: string; data: Uint8Array },
    ): Promise<string | null> => {
      const parent = getParentWindow(event.sender)
      const saveOptions = {
        title: '导出 Excel',
        defaultPath: params.defaultName,
        filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
      }

      const result = parent
        ? await dialog.showSaveDialog(parent, saveOptions)
        : await dialog.showSaveDialog(saveOptions)

      if (result.canceled || !result.filePath) return null

      const target = result.filePath
      await writeFileAtomic(target, Buffer.from(params.data))

      return target
    },
  )

  handle('showItemInFolder', (_event, filePath: string): void => {
    if (filePath) {
      shell.showItemInFolder(filePath)
    }
  })

  handle('listExcelHistory', (): Promise<ExcelHistoryItem[]> =>
    getExcelHistoryStore().listHistory(),
  )

  handle('loadExcelHistory', (_event, id: string) =>
    getExcelHistoryStore().readRecord(id),
  )

  handle('saveExcelHistory', async (_event, params: SaveExcelHistoryParams) => {
    const store = getExcelHistoryStore()
    const limit =
      (await readSettings().catch(() => null))?.excelHistoryLimit ??
      DEFAULT_HISTORY_LIMIT

    await store.saveRecord(params, limit)
    return store.listHistory()
  })

  handle(
    'updateExcelHistoryFilter',
    (_event, id: string, filter: ExcelFilterSnapshot) =>
      getExcelHistoryStore().updateFilter(id, filter),
  )

  handle('renameExcelHistory', async (_event, id: string, name: string) => {
    const store = getExcelHistoryStore()

    await store.renameRecord(id, name)
    return store.listHistory()
  })

  handle('deleteExcelHistory', async (_event, id: string) => {
    const store = getExcelHistoryStore()

    await store.deleteRecord(id)
    return store.listHistory()
  })

  handle('clearExcelHistory', async () => {
    const store = getExcelHistoryStore()

    await store.clearRecords()
    return store.listHistory()
  })

  handle('setExcelHistoryLimit', (_event, limit: number) =>
    saveExcelHistoryLimit(limit),
  )
}
