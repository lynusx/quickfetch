/**
 * Vitest 逻辑回归测试使用的轻量 Electron stub。
 * 仅提供主进程模块在 Node 环境下导入所需的最小 API 表面。
 */
export const app = {
  isPackaged: false,
  getPath: () => process.cwd(),
  getName: () => 'QuickFetch',
  getVersion: () => '0.0.0',
  whenReady: async () => undefined,
  on: () => undefined,
  quit: () => undefined,
}

export const ipcMain = {
  handle: () => undefined,
  on: () => undefined,
  removeHandler: () => undefined,
}

export const shell = {
  openPath: async () => '',
}

export const dialog = {
  showOpenDialog: async () => ({ canceled: true, filePaths: [] as string[] }),
}

export default { app, ipcMain, shell, dialog }
