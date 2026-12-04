import { ipcMain, shell } from 'electron'
import { mkdir } from 'node:fs/promises'

import type { LogInfo } from '../../shared/ipc'
import { IPC_SEND } from '../../shared/ipc'
import { createRendererLogIngestor, logger } from '../services/log'
import { handle } from './handle'

export const registerLogsIpc = (): void => {
  handle('getLogInfo', (): LogInfo => logger.getInfo())

  handle('openLogDir', async (): Promise<string | null> => {
    const { dir } = logger.getInfo()

    if (!dir) return '日志目录尚未初始化'

    try {
      await mkdir(dir, { recursive: true })
    } catch {
      // 创建失败交给 openPath 返回可读错误
    }

    const error = await shell.openPath(dir)

    return error || null
  })

  const ingest = createRendererLogIngestor({ sink: logger })

  ipcMain.on(IPC_SEND.logRenderer, (_event, value: unknown) => {
    try {
      ingest(value)
    } catch {
      // 渲染层日志是尽力而为，绝不能让异常回到 Electron 事件循环
    }
  })
}
