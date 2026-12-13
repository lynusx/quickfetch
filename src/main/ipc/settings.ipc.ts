import { app, dialog } from 'electron'
import { basename } from 'node:path'

import type {
  AppPreferences,
  DirectoryInfo,
  ScanCategory,
} from '../../shared/ipc'
import {
  clearEntryRoot,
  readSettings,
  refreshEntryMachines,
  reprobeCategoryShares,
  savePreferences,
  saveTypeCatalog,
  settingsFilePath,
  setupEntryRoot,
} from '../services/settings'
import { checkCategoryNetwork } from '../utils/networkEnv'
import { triggerDeferredAutoCheckIfNeeded } from '../services/update'
import { handle } from './handle'
import { getParentWindow } from './window'

export const registerSettingsIpc = (): void => {
  handle('getVersion', () => app.getVersion())

  handle(
    'pickDirectory',
    async (
      event,
      options: { title?: string; defaultPath?: string } = {},
    ): Promise<DirectoryInfo | null> => {
      const parent = getParentWindow(event.sender)
      const defaultPath = options.defaultPath?.trim()
      const windowOptions: Electron.OpenDialogOptions = {
        title: options.title ?? '请选择目录',
        defaultPath: defaultPath || app.getPath('desktop'),
        properties: ['openDirectory', 'createDirectory'],
      }

      const result = parent
        ? await dialog.showOpenDialog(parent, windowOptions)
        : await dialog.showOpenDialog(windowOptions)

      if (result.canceled || !result.filePaths.length) return null

      const path = result.filePaths[0]

      return { path, name: basename(path) || path }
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

  handle('clearEntryRoot', (_event, category: ScanCategory) =>
    clearEntryRoot(category),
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

  handle('checkNetwork', async (_event, category: ScanCategory) => {
    const result = await checkCategoryNetwork(category)
    if (category === 'el' && result.ok) {
      triggerDeferredAutoCheckIfNeeded()
    }
    return result
  })
}
