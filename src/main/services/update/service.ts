import { BrowserWindow, app } from 'electron'
import { autoUpdater } from 'electron-updater'

import type { AppPreferences, UpdateState } from '../../../shared/ipc'
import { IPC_EVENTS } from '../../../shared/ipc'
import { onActivityChange } from '../../utils/activity'
import { checkCategoryNetwork } from '../../utils/networkEnv'
import { getExcelHistoryStore } from '../excel'
import { logger } from '../log'
import { flushScanPersistence } from '../scanner/registry'
import { flushSettingsWrites } from '../settings'
import { detectInstallMode } from './installMode'
import {
  describeUpdateError,
  isCancellationError,
  isTransientCheckError,
} from './errors'
import {
  describeUnpackagedDisabledMessage,
  initialState,
  reduceUpdateState,
} from './state'
import { getTaskBlock } from './taskGate'

/** 启动后延迟检查：让窗口先完成首屏，避免和设置读盘、日志初始化抢资源 */
const AUTO_CHECK_DELAY_MS = 10_000
const TASK_RECOMPUTE_DELAY_MS = 250
const INSTALL_FALLBACK_MS = 15_000
/** 检查失败的瞬时错误重试间隔；覆盖发版后 CDN 短暂 5xx */
const CHECK_RETRY_DELAYS_MS = [2_000, 5_000]
/** 静默下载失败后的自动重试间隔（共重试 3 次，应对 GitHub 下载链路抖动） */
const DOWNLOAD_RETRY_DELAYS_MS = [5_000, 15_000, 30_000]

let state: UpdateState = initialState(app.getVersion(), 'portable')
let preferences: AppPreferences | null = null
let autoCheckTimer: NodeJS.Timeout | null = null
let taskRecomputeTimer: NodeJS.Timeout | null = null
let installFallbackTimer: NodeJS.Timeout | null = null
let unsubscribeActivity: (() => void) | null = null
let listenersAttached = false
let installing = false
/** 每次应用启动严格最多自动检查一次 */
let startupAutoCheckAttempted = false
/** 下载重试循环进行中时，抑制 autoUpdater.on('error') 提前切 error 打断重试 */
let downloadingInLoop = false

const broadcast = (): void => {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(IPC_EVENTS.updateState, state)
    }
  }
}

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const clearAutoCheck = (): void => {
  if (!autoCheckTimer) return

  clearTimeout(autoCheckTimer)
  autoCheckTimer = null
}

const clearInstallFallback = (): void => {
  if (!installFallbackTimer) return

  clearTimeout(installFallbackTimer)
  installFallbackTimer = null
}

const refreshTaskBlock = (): void => {
  const block = getTaskBlock()

  state = reduceUpdateState(state, {
    type: 'tasks',
    blocked: block.blocked,
    reason: block.reason,
  })
}

const scheduleTaskRecompute = (): void => {
  if (taskRecomputeTimer) return

  taskRecomputeTimer = setTimeout(() => {
    taskRecomputeTimer = null

    const block = getTaskBlock()

    if (
      block.blocked === state.blockedByTasks &&
      block.reason === state.blockedReason
    ) {
      return
    }

    state = reduceUpdateState(state, {
      type: 'tasks',
      blocked: block.blocked,
      reason: block.reason,
    })
    broadcast()
  }, TASK_RECOMPUTE_DELAY_MS)

  taskRecomputeTimer.unref?.()
}

const scheduleAutoCheck = (): void => {
  clearAutoCheck()

  if (
    startupAutoCheckAttempted ||
    !app.isPackaged ||
    preferences?.updateAutoCheckEnabled !== true
  ) {
    return
  }

  autoCheckTimer = setTimeout(() => {
    autoCheckTimer = null
    if (startupAutoCheckAttempted) return
    void checkForUpdates({ manual: false })
  }, AUTO_CHECK_DELAY_MS)

  autoCheckTimer.unref?.()
}

const attachUpdaterListeners = (): void => {
  if (listenersAttached) return

  listenersAttached = true

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowDowngrade = false
  autoUpdater.allowPrerelease = false
  autoUpdater.logger = {
    info: (message?: unknown) =>
      logger.info('update', 'updater.info', { message: String(message ?? '') }),
    warn: (message?: unknown) =>
      logger.warn('update', 'updater.warn', { message: String(message ?? '') }),
    error: (message?: unknown) => {
      // 检查重试循环内的瞬时网络超时由外层统一决定最终等级，避免关闭调试日志时误落盘 ERROR
      if (state.phase === 'checking') {
        logger.warn('update', 'updater.error', {
          message: String(message ?? ''),
        })
        return
      }
      logger.error('update', 'updater.error', {
        message: String(message ?? ''),
      })
    },
    debug: (message?: unknown) =>
      logger.debug('update', 'updater.debug', {
        message: String(message ?? ''),
      }),
  }

  autoUpdater.on('update-available', (info) => {
    if (state.phase !== 'checking') return

    const shouldSilentDownload =
      !state.lastCheckManual && state.installMode === 'installed'

    state = reduceUpdateState(state, {
      type: 'update-available',
      version: info.version,
      releaseDate: info.releaseDate ?? null,
      at: Date.now(),
    })
    logger.info('update', 'update.available', {
      version: info.version,
      manual: state.lastCheckManual,
      installMode: state.installMode,
      silentDownload: shouldSilentDownload,
    })
    broadcast()

    if (shouldSilentDownload) {
      void downloadUpdate({
        silent: true,
        maxRetries: DOWNLOAD_RETRY_DELAYS_MS.length,
      })
    }
  })

  autoUpdater.on('update-not-available', () => {
    if (state.phase !== 'checking') return

    state = reduceUpdateState(state, {
      type: 'update-not-available',
      at: Date.now(),
    })
    logger.info('update', 'update.not-available', {})
    broadcast()
  })

  autoUpdater.on('download-progress', (progress) => {
    if (state.phase !== 'downloading') return

    state = reduceUpdateState(state, {
      type: 'download-progress',
      percent: progress.percent,
      transferred: progress.transferred,
      total: progress.total,
      bytesPerSecond: progress.bytesPerSecond,
    })
    broadcast()
  })

  autoUpdater.on('update-downloaded', () => {
    if (state.phase !== 'downloading') return

    const block = getTaskBlock()

    state = reduceUpdateState(state, { type: 'downloaded' })
    state = reduceUpdateState(state, {
      type: 'tasks',
      blocked: block.blocked,
      reason: block.reason,
    })
    logger.info('update', 'update.downloaded', {
      version: state.availableVersion,
    })
    broadcast()
  })

  autoUpdater.on('error', (error) => {
    if (isCancellationError(error)) return

    // 检查或下载重试循环期间的失败由外层循环统一处理，
    // 这里再改状态会打断重试（error 事件可能先于 promise reject 触发）。
    if (state.phase === 'checking' || downloadingInLoop) {
      logger.debug('update', 'update.loop.error-event', {
        phase: state.phase,
        error,
      })
      return
    }

    if (state.phase === 'installing') {
      installing = false
      clearInstallFallback()
    }

    if (state.phase !== 'downloading' && state.phase !== 'installing') {
      return
    }

    const stage = state.phase === 'downloading' ? 'download' : 'install'

    logger.warn('update', 'update.error', { error, stage })
    state = reduceUpdateState(state, {
      type: 'failed',
      stage,
      message: describeUpdateError(error),
    })
    broadcast()
  })
}

export const initUpdateService = (
  nextPreferences: AppPreferences | null,
): void => {
  preferences = nextPreferences
  state = initialState(app.getVersion(), detectInstallMode())

  attachUpdaterListeners()
  unsubscribeActivity ??= onActivityChange(scheduleTaskRecompute)
  refreshTaskBlock()

  if (!app.isPackaged) {
    state = reduceUpdateState(state, {
      type: 'disabled',
      message: describeUnpackagedDisabledMessage(
        Boolean(process.env['ELECTRON_RENDERER_URL']),
      ),
    })
    return
  }

  if (!nextPreferences) {
    state = {
      ...state,
      message: '配置读取失败，未自动检查更新',
    }
    return
  }

  scheduleAutoCheck()
}

export const applyUpdatePreferences = (next: AppPreferences): void => {
  preferences = next

  if (!app.isPackaged || installing) return

  if (next.updateAutoCheckEnabled) {
    if (
      state.phase === 'idle' ||
      state.phase === 'up-to-date' ||
      state.phase === 'error'
    ) {
      scheduleAutoCheck()
    }
    return
  }

  clearAutoCheck()
}

export const getUpdateState = (): UpdateState => state

/**
 * 若此前启动时因处于 JA-PDA 隔离内网跳过了自动检查，
 * 当后续检测到设备切回办公网（如 EL 网络守卫放行）时补触发一次后台自动检查。
 */
export const triggerDeferredAutoCheckIfNeeded = (): void => {
  if (
    startupAutoCheckAttempted ||
    !app.isPackaged ||
    installing ||
    preferences?.updateAutoCheckEnabled !== true ||
    state.phase !== 'idle'
  ) {
    return
  }

  void checkForUpdates({ manual: false })
}

export const isInstallingUpdate = (): boolean => installing

export const checkForUpdates = async (
  options: { manual?: boolean } = {},
): Promise<UpdateState> => {
  if (!app.isPackaged) {
    state = reduceUpdateState(state, {
      type: 'disabled',
      message: describeUnpackagedDisabledMessage(
        Boolean(process.env['ELECTRON_RENDERER_URL']),
      ),
    })
    broadcast()
    return state
  }

  if (
    installing ||
    state.phase === 'checking' ||
    state.phase === 'downloading' ||
    state.phase === 'downloaded'
  ) {
    return state
  }

  clearAutoCheck()

  const manual = options.manual === true

  if (!manual) {
    // 质量专用内网（JA-PDA）物理隔离无外网：后台自动检查静默跳过，保留待检查标记以便切回办公网时补检
    const officeNet = await checkCategoryNetwork('el').catch(() => null)
    if (officeNet && !officeNet.ok) {
      logger.info('update', 'update.check.skipped-network', {
        reason: officeNet.reason,
        wifiSsid: officeNet.wifiSsid,
      })
      return state
    }
    startupAutoCheckAttempted = true
  }

  state = reduceUpdateState(state, {
    type: 'check-started',
    manual,
    at: Date.now(),
  })
  broadcast()
  logger.info('update', 'update.check.start', {
    manual,
  })

  try {
    let lastError: unknown = null

    for (let attempt = 0; attempt <= CHECK_RETRY_DELAYS_MS.length; attempt++) {
      try {
        const result = await autoUpdater.checkForUpdates()

        if (!result) {
          state = reduceUpdateState(state, {
            type: 'disabled',
            message: '更新器未启用',
          })
          broadcast()
        }

        return state
      } catch (error) {
        if (isCancellationError(error)) return state

        lastError = error

        if (
          attempt >= CHECK_RETRY_DELAYS_MS.length ||
          !isTransientCheckError(error)
        ) {
          break
        }

        const delayMs = CHECK_RETRY_DELAYS_MS[attempt]

        logger.warn('update', 'update.check.retry', {
          attempt: attempt + 1,
          delayMs,
          error,
        })

        await delay(delayMs)

        // 用户在等待期间关闭/切换了状态，不再继续重试
        if (state.phase !== 'checking') return state
      }
    }

    logger.warn('update', 'update.check.failed', { error: lastError })
    state = reduceUpdateState(state, {
      type: 'failed',
      stage: 'check',
      message: describeUpdateError(lastError),
      at: Date.now(),
    })
    broadcast()
  } catch (error) {
    // 理论到不了这里；兜底避免重试循环外的异常把状态卡在 checking
    logger.error('update', 'update.check.unexpected', { error })
    state = reduceUpdateState(state, {
      type: 'failed',
      stage: 'check',
      message: describeUpdateError(error),
      at: Date.now(),
    })
    broadcast()
  }

  return state
}

export const downloadUpdate = async (
  options: { silent?: boolean; maxRetries?: number } = {},
): Promise<UpdateState> => {
  if (state.installMode !== 'installed') return state
  const canStart =
    state.phase === 'available' ||
    (state.phase === 'error' && Boolean(state.availableVersion))
  if (!canStart) return state

  const silent = options.silent === true
  const maxRetries = Math.max(0, Math.trunc(options.maxRetries ?? 0))

  state = reduceUpdateState(state, { type: 'download-started', silent })
  broadcast()
  logger.info('update', 'update.download.start', {
    version: state.availableVersion,
    silent,
    maxRetries,
  })

  downloadingInLoop = true
  try {
    let lastError: unknown = null

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        await autoUpdater.downloadUpdate()
        return state
      } catch (error) {
        if (isCancellationError(error)) return state

        lastError = error
        if (attempt >= maxRetries) break

        const delayMs =
          DOWNLOAD_RETRY_DELAYS_MS[attempt] ??
          DOWNLOAD_RETRY_DELAYS_MS[DOWNLOAD_RETRY_DELAYS_MS.length - 1]

        logger.warn('update', 'update.download.retry', {
          attempt: attempt + 1,
          maxRetries,
          delayMs,
          silent,
          error,
        })

        await delay(delayMs)

        if (state.phase !== 'downloading') return state
      }
    }

    logger.error('update', 'update.download.failed', {
      version: state.availableVersion,
      silent,
      attempts: maxRetries + 1,
      error: lastError,
    })
    state = reduceUpdateState(state, {
      type: 'failed',
      stage: 'download',
      message: describeUpdateError(lastError),
    })
    broadcast()
  } finally {
    downloadingInLoop = false
  }

  return state
}

export const installUpdate = async (): Promise<UpdateState> => {
  if (state.installMode !== 'installed') return state
  if (state.phase !== 'downloaded' || installing) return state

  const block = getTaskBlock()

  if (block.blocked) {
    state = reduceUpdateState(state, {
      type: 'tasks',
      blocked: true,
      reason: block.reason,
    })
    logger.info('update', 'update.install.blocked', { reason: block.reason })
    broadcast()
    return state
  }

  // 在异步 flush 前立即加锁并切态，消除 3 秒窗口内的重入与任务抢跑 TOCTOU
  installing = true
  state = reduceUpdateState(state, { type: 'install-started' })
  broadcast()

  // 安装会直接退出进程：等扫描历史、Excel 历史与设置写队列收尾，最多 3 秒
  await Promise.race([
    Promise.all([
      flushScanPersistence(3000),
      getExcelHistoryStore().flush(),
      flushSettingsWrites(),
    ]),
    delay(3000),
  ]).catch(() => undefined)

  logger.info('update', 'update.install.start', {
    version: state.availableVersion,
  })
  await logger.flush().catch(() => undefined)

  setTimeout(() => {
    try {
      autoUpdater.quitAndInstall(false, true)
    } catch (error) {
      installing = false
      clearInstallFallback()
      logger.error('update', 'update.install.failed', { error })
      state = reduceUpdateState(state, {
        type: 'failed',
        stage: 'install',
        message: '安装程序启动失败，请重试或打开下载页面手动安装',
      })
      broadcast()
    }
  }, 200)

  installFallbackTimer = setTimeout(() => {
    if (!installing) return

    installing = false
    logger.warn('update', 'update.install.timeout', {})
    state = reduceUpdateState(state, {
      type: 'failed',
      stage: 'install',
      message: '安装程序未启动，请打开下载页面手动安装',
    })
    broadcast()
  }, INSTALL_FALLBACK_MS)

  installFallbackTimer.unref?.()

  return state
}

export const disposeUpdateService = (): void => {
  clearAutoCheck()
  clearInstallFallback()

  if (taskRecomputeTimer) {
    clearTimeout(taskRecomputeTimer)
    taskRecomputeTimer = null
  }

  unsubscribeActivity?.()
  unsubscribeActivity = null
}
