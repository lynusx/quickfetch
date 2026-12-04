import { app, dialog } from 'electron'
import { createConnection } from 'node:net'
import { basename } from 'node:path'

import type {
  AppPreferences,
  DirectoryInfo,
  ScanCategory,
} from '../../shared/ipc'
import {
  readSettings,
  refreshEntryMachines,
  reprobeCategoryShares,
  savePreferences,
  saveTypeCatalog,
  settingsFilePath,
  setupEntryRoot,
} from '../services/settings'
import { handle } from './handle'
import { getParentWindow } from './window'

const probeTcpHost = (
  host: string,
  port = 445,
  timeoutMs = 1500,
): Promise<boolean> => {
  const trimmedHost = host.trim()
  if (!trimmedHost) return Promise.resolve(false)

  const clampedTimeout = Math.min(Math.max(timeoutMs, 300), 5000)

  return new Promise((resolve) => {
    let settled = false
    const finish = (reachable: boolean) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(reachable)
    }

    const socket = createConnection({ host: trimmedHost, port })
    socket.setTimeout(clampedTimeout)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

export const registerSettingsIpc = (): void => {
  handle('getVersion', () => app.getVersion())

  handle(
    'pickDirectory',
    async (
      event,
      options: { title?: string } = {},
    ): Promise<DirectoryInfo | null> => {
      const parent = getParentWindow(event.sender)
      const windowOptions: Electron.OpenDialogOptions = {
        title: options.title ?? '请选择目录',
        properties: ['openDirectory', 'createDirectory'],
      }

      const result = parent
        ? await dialog.showOpenDialog(parent, windowOptions)
        : await dialog.showOpenDialog(windowOptions)

      if (result.canceled || !result.filePaths.length) return null

      const path = result.filePaths[0]

      return { path, name: basename(path) }
    },
  )

  handle('readSettings', () => readSettings())

  handle('getSettingsPath', () => settingsFilePath())

  handle(
    'setupEntryRoot',
    (_event, category: ScanCategory, entryRoot: string) =>
      setupEntryRoot(category, entryRoot),
  )

  handle('refreshEntryMachines', (_event, category: ScanCategory) =>
    refreshEntryMachines(category),
  )

  // 外观变更统一由 main/index.ts 的 onSettingsChange 在写盘成功后应用，
  // 避免这里写盘前抢先改系统主题导致失败时状态不一致
  handle('savePreferences', (_event, patch: Partial<AppPreferences>) =>
    savePreferences(patch),
  )

  handle(
    'setTypeCatalog',
    (
      _event,
      category: ScanCategory,
      types: string[],
      groups?: Record<string, string>,
    ) => saveTypeCatalog(category, types, groups),
  )

  handle('reprobeShares', (_event, category: 'lxt' | 'pl', keys?: string[]) =>
    reprobeCategoryShares(category, keys),
  )

  handle(
    'probeHost',
    (_event, host: string, port?: number, timeoutMs?: number) =>
      probeTcpHost(host, port, timeoutMs),
  )
}
