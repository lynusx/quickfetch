import { app } from 'electron'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import type {
  StorageCleanupMode,
  StorageCleanupResult,
  StorageUsage,
} from '../../../shared/ipc'
import { resolveSessionDataDir } from '../../utils/runtimePaths'
import { logger } from '../log'
import { flushScanPersistence } from '../scanner/registry'
import { flushSettingsWrites } from '../settings'
import { getUpdateState, isInstallingUpdate } from '../update'
import { getTaskBlock } from '../update/taskGate'

/**
 * 存储空间统计与重启无锁清理（见 ADR-0005）。
 *
 * - 清理缓存：Chromium 各类缓存 + electron-updater 下载缓存 + 残留 `.tmp`；
 *   明确保留 `Local Storage`（保存扫描页已选不良类型）、`settings.json`、`history/`、`logs/`。
 * - 清空数据：连同 `userData` 与整个 `sessionData`、`updaterCache` 一并删除，恢复初始态。
 */

export const CHROMIUM_CACHE_ENTRIES = [
  'Cache',
  'Code Cache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GPUCache',
  'GPUPersistentCache',
  'GrShaderCache',
  'ShaderCache',
  'Shared Dictionary',
] as const

const PENDING_CLEANUP_FILE = '.pending-cleanup.json'

export interface StorageDirs {
  userDataDir: string
  sessionDataDir: string
  updaterCacheDir: string
}

let relaunchingForCleanup = false

export const isRelaunchingForCleanup = (): boolean => relaunchingForCleanup

export const resolveUpdaterCacheDir = (): string => {
  if (process.platform === 'win32') {
    const base = process.env['LOCALAPPDATA'] || app.getPath('temp')
    return join(base, 'quickfetch-updater')
  }

  if (process.platform === 'darwin') {
    return join(app.getPath('home'), 'Library', 'Caches', 'quickfetch-updater')
  }

  const base =
    process.env['XDG_CACHE_HOME'] || join(app.getPath('home'), '.cache')
  return join(base, 'quickfetch-updater')
}

export const resolveStorageDirs = (): StorageDirs => {
  let sessionDataDir: string
  try {
    sessionDataDir = app.getPath('sessionData')
  } catch {
    sessionDataDir = resolveSessionDataDir()
  }

  return {
    userDataDir: app.getPath('userData'),
    sessionDataDir,
    updaterCacheDir: resolveUpdaterCacheDir(),
  }
}

/** 递归统计路径体积（字节）；不存在或无权限时静默计 0 */
export const measurePathBytes = async (targetPath: string): Promise<number> => {
  try {
    const info = await lstat(targetPath)
    if (info.isFile()) return info.size
    if (!info.isDirectory()) return 0

    const entries = await readdir(targetPath, { withFileTypes: true })
    let total = 0
    for (const entry of entries) {
      total += await measurePathBytes(join(targetPath, entry.name))
    }
    return total
  } catch {
    return 0
  }
}

const measureTempFilesInDir = async (dir: string): Promise<number> => {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    let total = 0
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.tmp')) continue
      total += await measurePathBytes(join(dir, entry.name))
    }
    return total
  } catch {
    return 0
  }
}

export const computeStorageUsage = async (
  dirs: StorageDirs,
): Promise<StorageUsage> => {
  const [
    chromiumCacheSizes,
    updaterCacheBytes,
    rootTmpBytes,
    scanTmpBytes,
    excelTmpBytes,
    userDataBytes,
    sessionDataBytes,
  ] = await Promise.all([
    Promise.all(
      CHROMIUM_CACHE_ENTRIES.map((name) =>
        measurePathBytes(join(dirs.sessionDataDir, name)),
      ),
    ),
    measurePathBytes(dirs.updaterCacheDir),
    measureTempFilesInDir(dirs.userDataDir),
    measureTempFilesInDir(join(dirs.userDataDir, 'history', 'scan')),
    measureTempFilesInDir(join(dirs.userDataDir, 'history', 'excel')),
    measurePathBytes(dirs.userDataDir),
    measurePathBytes(dirs.sessionDataDir),
  ])

  const chromiumCacheBytes = chromiumCacheSizes.reduce((sum, n) => sum + n, 0)
  const cacheBytes =
    chromiumCacheBytes +
    updaterCacheBytes +
    rootTmpBytes +
    scanTmpBytes +
    excelTmpBytes
  const allDataBytes = userDataBytes + sessionDataBytes + updaterCacheBytes

  return { cacheBytes, allDataBytes }
}

export const writePendingCleanupMarker = (
  userDataDir: string,
  mode: StorageCleanupMode,
): void => {
  mkdirSync(userDataDir, { recursive: true })
  const markerPath = join(userDataDir, PENDING_CLEANUP_FILE)
  writeFileSync(
    markerPath,
    JSON.stringify({ mode, createdAt: Date.now() }),
    'utf8',
  )
}

const removeTempFilesSync = (dir: string): void => {
  if (!existsSync(dir)) return
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.tmp')) continue
      try {
        rmSync(join(dir, entry.name), { force: true })
      } catch {
        // 单个临时文件删不掉时跳过
      }
    }
  } catch {
    // 忽略目录不可读
  }
}

const safeRmSync = (target: string): void => {
  try {
    rmSync(target, { recursive: true, force: true })
  } catch {
    // 忽略个别被占用或不存在的路径，避免阻断启动
  }
}

/**
 * 在新进程启动最早期（`app.whenReady()`、日志初始化、配置加载前）同步执行无锁清理。
 * 返回本次执行的清理模式；若无待清理标记返回 null。
 */
export const applyPendingCleanupSync = (
  dirs: StorageDirs,
): StorageCleanupMode | null => {
  const markerPath = join(dirs.userDataDir, PENDING_CLEANUP_FILE)
  if (!existsSync(markerPath)) return null

  let mode: StorageCleanupMode | null = null
  try {
    const raw = readFileSync(markerPath, 'utf8')
    const parsed = JSON.parse(raw) as { mode?: unknown }
    if (parsed.mode === 'cache' || parsed.mode === 'all') {
      mode = parsed.mode
    }
  } catch {
    mode = null
  } finally {
    safeRmSync(markerPath)
  }

  if (!mode) return null

  // 两种模式都清理更新器下载缓存
  safeRmSync(dirs.updaterCacheDir)

  if (mode === 'cache') {
    for (const name of CHROMIUM_CACHE_ENTRIES) {
      safeRmSync(join(dirs.sessionDataDir, name))
    }
    removeTempFilesSync(dirs.userDataDir)
    removeTempFilesSync(join(dirs.userDataDir, 'history', 'scan'))
    removeTempFilesSync(join(dirs.userDataDir, 'history', 'excel'))
    return 'cache'
  }

  // mode === 'all'：彻底清空应用数据与整个 Chromium sessionData
  safeRmSync(dirs.sessionDataDir)
  safeRmSync(join(dirs.userDataDir, 'history'))
  safeRmSync(join(dirs.userDataDir, 'logs'))
  safeRmSync(join(dirs.userDataDir, 'excel-history'))

  if (existsSync(dirs.userDataDir)) {
    try {
      for (const entry of readdirSync(dirs.userDataDir, {
        withFileTypes: true,
      })) {
        if (
          entry.name === 'settings.json' ||
          entry.name.startsWith('settings.json.') ||
          entry.name.endsWith('.tmp')
        ) {
          safeRmSync(join(dirs.userDataDir, entry.name))
        }
      }
    } catch {
      // 忽略目录枚举异常
    }
  }

  return 'all'
}

export const getStorageUsage = (): Promise<StorageUsage> =>
  computeStorageUsage(resolveStorageDirs())

export const cleanupStorageAndRelaunch = async (
  mode: StorageCleanupMode,
): Promise<StorageCleanupResult> => {
  if (relaunchingForCleanup) return { ok: true }

  const taskBlock = getTaskBlock()
  if (taskBlock.blocked) {
    return {
      ok: false,
      blockedReason:
        taskBlock.reason?.replace('再安装', '再清理') ??
        '当前有任务正在进行，请等任务结束后再清理',
    }
  }

  const updateState = getUpdateState()
  if (isInstallingUpdate() || updateState.phase === 'downloading') {
    return {
      ok: false,
      blockedReason: '正在下载或安装更新，请稍后再执行清理',
    }
  }

  relaunchingForCleanup = true

  // 「清理缓存」承诺保留历史与配置，退出前先等在途写盘收尾，避免 .tmp 残片被启动清理误删
  if (mode === 'cache') {
    await Promise.race([
      Promise.all([flushScanPersistence(3000), flushSettingsWrites()]),
      new Promise<void>((resolve) => setTimeout(resolve, 3000)),
    ]).catch(() => undefined)
  }

  const dirs = resolveStorageDirs()
  logger.info('storage', 'storage.cleanup.scheduled', {
    mode,
    userDataDir: dirs.userDataDir,
    sessionDataDir: dirs.sessionDataDir,
    updaterCacheDir: dirs.updaterCacheDir,
  })

  writePendingCleanupMarker(dirs.userDataDir, mode)
  await logger.close(500).catch(() => undefined)

  // 延迟 150ms 确保 IPC 返回值先送达渲染层，再直接 exit(0) 避免与新进程竞争单实例锁
  setTimeout(() => {
    app.relaunch()
    app.exit(0)
  }, 150)

  return { ok: true }
}
