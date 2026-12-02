import { dialog } from 'electron'

import { writeFileAtomic } from '../utils/atomicWrite'
import { getParentWindow } from './settings.ipc'
import { handle } from './handle'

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
}
