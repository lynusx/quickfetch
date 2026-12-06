import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, dialog, shell } from 'electron'

import type {
  ExcelFilterSnapshot,
  ExcelHistoryItem,
  PickedExcelFile,
  SaveExcelHistoryParams,
} from '../../shared/ipc'
import { DEFAULT_HISTORY_LIMIT } from '../../shared/historyLimit'
import {
  buildStyledExcelBuffer,
  getExcelHistoryStore,
  readExcelBuffer,
} from '../services/excel'
import type { ExportCellValue } from '../services/excel'
import { readSettings, saveExcelHistoryLimit } from '../services/settings'
import { writeFileAtomic } from '../utils/atomicWrite'
import { handle } from './handle'
import { getParentWindow } from './window'

export const registerExcelIpc = (): void => {
  handle('pickExcel', async (event): Promise<string | null> => {
    const parent = getParentWindow(event.sender)
    const openOptions: Electron.OpenDialogOptions = {
      title: '选择 Excel 文件',
      defaultPath: app.getPath('downloads'),
      filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
      properties: ['openFile'],
    }

    const result = parent
      ? await dialog.showOpenDialog(parent, openOptions)
      : await dialog.showOpenDialog(openOptions)

    const filePath = result.filePaths[0]
    if (result.canceled || !filePath) return null

    return filePath
  })

  handle(
    'readExcelFile',
    async (_event, filePath: string): Promise<PickedExcelFile> => {
      const buffer = await readFile(filePath)
      const sheets = await readExcelBuffer(buffer)

      return {
        name: basename(filePath),
        size: buffer.byteLength,
        sheets,
      }
    },
  )

  handle('readExcel', (_event, params: { data: Uint8Array }) =>
    readExcelBuffer(params.data),
  )

  handle(
    'saveExcel',
    async (
      event,
      params: {
        defaultName: string
        rows: ExportCellValue[][]
        sheetName?: string
      },
    ): Promise<string | null> => {
      const parent = getParentWindow(event.sender)
      const saveOptions = {
        title: '导出 Excel',
        defaultPath: join(app.getPath('downloads'), params.defaultName),
        filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
      }

      const result = parent
        ? await dialog.showSaveDialog(parent, saveOptions)
        : await dialog.showSaveDialog(saveOptions)

      if (result.canceled || !result.filePath) return null

      const target = result.filePath
      const buffer = await buildStyledExcelBuffer(
        params.rows,
        params.sheetName ?? '解析结果',
      )
      await writeFileAtomic(target, buffer)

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
