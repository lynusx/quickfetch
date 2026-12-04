import type { ScanCategory, ScanHistoryItem } from '../../shared/ipc'
import { getArchive } from '../services/scanner'
import { saveHistoryLimit } from '../services/settings'
import { handle } from './handle'

export const registerHistoryIpc = (): void => {
  handle('listScanHistory', (): Promise<ScanHistoryItem[]> =>
    getArchive().list(),
  )

  handle('loadScanHistory', (_event, taskId: string) =>
    getArchive().load(taskId),
  )

  handle('renameScanHistory', async (_event, taskId: string, name: string) => {
    const archive = getArchive()

    await archive.rename(taskId, name)
    return archive.list()
  })

  handle('deleteScanHistory', async (_event, taskId: string) => {
    const archive = getArchive()

    await archive.remove(taskId)
    return archive.list()
  })

  handle('clearScanHistory', async (_event, category?: ScanCategory) => {
    const archive = getArchive()

    await archive.clear(category)
    return archive.list()
  })

  handle('setHistoryLimit', (_event, limit: number) => saveHistoryLimit(limit))
}
