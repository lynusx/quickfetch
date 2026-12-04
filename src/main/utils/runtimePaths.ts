import { app } from 'electron'
import { access, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Electron / Chromium 默认写入 userData 的内核缓存与 Profile 目录/文件白名单。
 *
 * 将 sessionData 迁出 userData 后，启动时仅清理这份白名单中的老版本遗留项，
 * 绝不触碰 settings.json、history/、logs/ 等应用数据。
 */
const LEGACY_CHROMIUM_ENTRIES = [
  'Cache',
  'Code Cache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GPUCache',
  'GPUPersistentCache',
  'GrShaderCache',
  'ShaderCache',
  'Shared Dictionary',
  'Local Storage',
  'Session Storage',
  'blob_storage',
  'Network',
  'DIPS',
  'DIPS-wal',
  'DIPS-shm',
  'Dictionaries',
  'Extension State',
  'Local State',
  'Preferences',
  'declarative_performance_observer.db',
  'declarative_performance_observer.db-journal',
  'Trust Tokens',
  'Trust Tokens-journal',
  'SharedStorage',
  'SharedStorage-wal',
  'VideoDecodeStats',
  'QuotaManager',
  'QuotaManager-journal',
] as const

/**
 * 解析 Chromium sessionData 的独立存放目录：
 * - Windows: %LOCALAPPDATA%\QuickFetch\chromium（与 electron-updater 缓存同在 LocalAppData）
 * - macOS: ~/Library/Caches/QuickFetch/chromium
 * - Linux: $XDG_CACHE_HOME/QuickFetch/chromium 或 ~/.cache/QuickFetch/chromium
 */
export const resolveSessionDataDir = (): string => {
  if (process.platform === 'win32') {
    const base = process.env['LOCALAPPDATA'] || app.getPath('temp')
    return join(base, 'QuickFetch', 'chromium')
  }

  if (process.platform === 'darwin') {
    return join(
      app.getPath('home'),
      'Library',
      'Caches',
      'QuickFetch',
      'chromium',
    )
  }

  const base =
    process.env['XDG_CACHE_HOME'] || join(app.getPath('home'), '.cache')
  return join(base, 'QuickFetch', 'chromium')
}

/**
 * 清理老版本遗留在 userData 根目录下的 Chromium 缓存与状态文件。
 * 单个条目被占用或不存在时静默跳过，绝不影响启动。
 */
export const cleanupLegacyChromiumFiles = async (
  userDataDir: string,
): Promise<void> => {
  await Promise.all(
    LEGACY_CHROMIUM_ENTRIES.map((name) =>
      rm(join(userDataDir, name), { recursive: true, force: true }).catch(
        () => undefined,
      ),
    ),
  )
}

const exists = async (path: string): Promise<boolean> => {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

const moveFileIfAbsent = async (src: string, dest: string): Promise<void> => {
  if (await exists(dest)) return

  try {
    await rename(src, dest)
  } catch {
    // 单个文件移动失败（如被占用）时跳过，留待下次启动重试
  }
}

/**
 * 将历史目录从旧版扁平结构迁移到 `history/scan/` 与 `history/excel/`：
 * - `userData/history/*.json`（及 `.tmp`）→ `userData/history/scan/`
 * - `userData/excel-history/*` → `userData/history/excel/`，迁完后删除空的 `excel-history/`
 *
 * 幂等、可重复执行；若目标文件已存在则不覆盖。
 */
export const migrateLegacyHistoryDirs = async (
  userDataDir: string,
): Promise<void> => {
  const historyRoot = join(userDataDir, 'history')
  const scanDir = join(historyRoot, 'scan')
  const excelDir = join(historyRoot, 'excel')
  const legacyExcelDir = join(userDataDir, 'excel-history')

  // 1. 迁移旧扫描历史文件（忽略已有子目录 scan / excel）
  try {
    const entries = await readdir(historyRoot, { withFileTypes: true })
    const legacyScanFiles = entries.filter(
      (entry) =>
        entry.isFile() &&
        (entry.name.endsWith('.json') || entry.name.endsWith('.tmp')),
    )

    if (legacyScanFiles.length > 0) {
      await mkdir(scanDir, { recursive: true })
      for (const entry of legacyScanFiles) {
        await moveFileIfAbsent(
          join(historyRoot, entry.name),
          join(scanDir, entry.name),
        )
      }
    }
  } catch {
    // history/ 尚不存在时跳过
  }

  // 2. 迁移旧 Excel 历史目录
  try {
    const entries = await readdir(legacyExcelDir, { withFileTypes: true })
    const files = entries.filter((entry) => entry.isFile())

    if (files.length > 0) {
      await mkdir(excelDir, { recursive: true })
      for (const entry of files) {
        await moveFileIfAbsent(
          join(legacyExcelDir, entry.name),
          join(excelDir, entry.name),
        )
      }
    }

    // 目录已空时清理旧目录
    const remaining = await readdir(legacyExcelDir)
    if (remaining.length === 0) {
      await rm(legacyExcelDir, { recursive: true, force: true })
    }
  } catch {
    // excel-history/ 不存在时跳过
  }
}
