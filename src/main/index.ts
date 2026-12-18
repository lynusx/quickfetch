import {
  BrowserWindow,
  app,
  nativeImage,
  nativeTheme,
  screen,
  shell,
} from 'electron'
import type { BrowserWindowConstructorOptions } from 'electron'
import { join } from 'node:path'

import { DEFAULT_PREFERENCES } from '../shared/ipc'
import { registerIpcHandlers } from './ipc'
import {
  applyThemeAppearance,
  initAppearanceService,
  rememberUiScale,
  resolveTitleBarOverlay,
  resolveWindowBackground,
  syncWindowScale,
} from './services/appearance'
import {
  cleanupSettingsTempFiles,
  onSettingsChange,
  readSettings,
} from './services/settings'
import { initLogger, logger } from './services/log'
import { getExcelHistoryStore } from './services/excel'
import {
  applyUpdatePreferences,
  disposeUpdateService,
  initUpdateService,
  isInstallingUpdate,
} from './services/update'
import {
  applyPendingCleanupSync,
  isRelaunchingForCleanup,
  resolveStorageDirs,
} from './services/storage'
import { getArchive, persistUnfinished } from './services/scanner'
import {
  cleanupLegacyChromiumFiles,
  migrateLegacyHistoryDirs,
  resolveSessionDataDir,
} from './utils/runtimePaths'

// 调大 libuv 文件系统线程池（Node 默认仅 4 个线程）：
// 防止车间离线 SMB 主机在内核层慢超时期间占满线程池，饿死并行健康机台读取与本地配置/历史 IO。
process.env['UV_THREADPOOL_SIZE'] ||= '16'

// electron-vite 在开发模式下注入渲染层 dev server 地址
const rendererDevUrl = process.env['ELECTRON_RENDERER_URL']

/**
 * 运行期窗口 / 任务栏图标。
 *
 * 打包时 Windows 用的是 electron-builder 嵌进 exe 的 build/icon.ico，
 * 但开发态和 macOS Dock 不读 exe 资源，会退回 Electron 默认图标；
 * 这里显式指一张同源的 PNG。
 *
 * 构建产物里读 out/renderer/img（vite 会把 public 目录拷进去），
 * dev server 模式不生成 out/renderer，要直接读源码里的 public 目录，
 * 否则 setIcon 会因为找不到文件抛错，整个启动流程停在这一步。
 */
const appIconPath = rendererDevUrl
  ? join(__dirname, '../../src/renderer/public/img/icon.png')
  : join(__dirname, '../renderer/img/icon.png')

// 图标只影响外观，读不到时不要让它拖垮启动
const appIcon = nativeImage.createFromPath(appIconPath)

const DEFAULT_WINDOW_WIDTH = 1280
const DEFAULT_WINDOW_HEIGHT = 800
const MIN_WINDOW_WIDTH = 1080
const MIN_WINDOW_HEIGHT = 600
/** 窗口与工作区边缘的留白，避免贴边或压住任务栏 */
const WINDOW_EDGE_MARGIN = 64

/**
 * 隐藏系统标题栏，只保留窗口控件。
 *
 * - macOS：hiddenInset 保留原生红绿灯，去掉系统标题
 * - Windows：hidden + titleBarOverlay 只画右上角按钮，去掉图标与标题。
 *   覆盖层底色设为全透明（#00000000），直接透出下层渲染层的 `.app-topbar`（--app-canvas），
 *   图标色随当前深浅色取 --gray-12。
 */
const resolveWindowChrome = (dark: boolean): BrowserWindowConstructorOptions =>
  process.platform === 'darwin'
    ? {
        titleBarStyle: 'hiddenInset',
        // 红绿灯高 12 DIP，在 44 DIP 顶栏中 y=16 严格垂直居中，水平占到约 68 DIP
        trafficLightPosition: { x: 16, y: 16 },
      }
    : {
        titleBarStyle: 'hidden',
        titleBarOverlay: resolveTitleBarOverlay(dark),
      }

/**
 * 按主屏工作区计算初始尺寸。
 *
 * workAreaSize 已排除任务栏，单位是 DIP，和 BrowserWindow 的宽高一致；
 * 因此在 125%/150% 缩放下也按逻辑像素判断，不会把窗口算出屏幕。
 */
const resolveWindowSize = (): { width: number; height: number } => {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize

  return {
    width: Math.max(
      MIN_WINDOW_WIDTH,
      Math.min(DEFAULT_WINDOW_WIDTH, width - WINDOW_EDGE_MARGIN),
    ),
    height: Math.max(
      MIN_WINDOW_HEIGHT,
      Math.min(DEFAULT_WINDOW_HEIGHT, height - WINDOW_EDGE_MARGIN),
    ),
  }
}

const createWindow = (): BrowserWindow => {
  const { width, height } = resolveWindowSize()
  const dark = nativeTheme.shouldUseDarkColors

  const window = new BrowserWindow({
    width,
    height,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    center: true,
    show: false,
    autoHideMenuBar: true,
    // 与画布同色，避免首屏渲染前闪白或闪黑
    backgroundColor: resolveWindowBackground(dark),
    title: '秒取',
    icon: appIcon.isEmpty() ? undefined : appIcon,
    ...resolveWindowChrome(dark),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  // 首屏加载完成后再次同步缩放，避免 Chromium 首次导航重置 zoomFactor
  syncWindowScale(window)
  window.webContents.on('did-finish-load', () => syncWindowScale(window))

  // 等首屏渲染完成再显示，避免白屏闪烁
  window.once('ready-to-show', () => window.show())

  logger.info('window', 'window.created', { id: window.id })

  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      logger.warn('window', 'window.load-failed', {
        errorCode,
        errorDescription,
        validatedURL,
        isMainFrame,
      })
    },
  )

  window.webContents.on('render-process-gone', (_event, details) => {
    logger.fatal('window', 'window.render-gone', {
      reason: details.reason,
      exitCode: details.exitCode,
    })
  })

  window.webContents.on('preload-error', (_event, preloadPath, error) => {
    logger.error('window', 'window.preload-error', { preloadPath, error })
  })

  window.on('unresponsive', () => {
    logger.warn('window', 'window.unresponsive', { id: window.id })
  })

  // 外部链接交给系统浏览器，不在应用内开新窗口
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (rendererDevUrl) {
    void window.loadURL(rendererDevUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

// 固定中文语言环境：日期控件与原生对话框按 zh-CN 显示
// 必须在 app ready 之前设置
app.commandLine.appendSwitch('lang', 'zh-CN')

// 自动化视觉验收等场景允许通过环境变量隔离 userData，避免触碰真实配置与单实例锁
const customUserDataDir = process.env['QUICKFETCH_USER_DATA_DIR']?.trim()
if (customUserDataDir) {
  app.setPath('userData', customUserDataDir)
}

// 将 Chromium 内核缓存与 Profile 迁出 userData，保持 userData 目录只含应用自身数据。
// 必须在 app ready 之前、且在 applyPendingCleanupSync(resolveStorageDirs()) 之前设置！
// 否则 app.getPath('sessionData') 会退回默认 userData，导致启动清理漏删 %LOCALAPPDATA%\QuickFetch\chromium。
app.setPath(
  'sessionData',
  customUserDataDir
    ? join(customUserDataDir, 'chromium')
    : resolveSessionDataDir(),
)

// 若上一次退出前触发了「清理缓存 / 清空数据」，在 Chromium 打开文件锁前无锁执行（见 ADR-0005）
const appliedCleanupMode = applyPendingCleanupSync(resolveStorageDirs())

// 只记录，不主动退出：现场工具宁可继续跑，也不要因为一次异常直接消失。
// initLogger 之前 logger 是 no-op，这段时间的异常仍会出现在终端。
process.on('uncaughtException', (error) => {
  logger.fatal('process', 'uncaught-exception', { error })
  console.error('主进程未捕获异常:', error)
})

process.on('unhandledRejection', (reason) => {
  logger.fatal('process', 'unhandled-rejection', { reason })
  console.error('主进程未处理的 Promise 拒绝:', reason)
})

// 单实例锁：双开时两个进程会共写同一份 settings.json / history，
// 后写覆盖先写，历史裁剪也会互相删记录。
const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  // 直接退出，绕过 before-quit，避免第二个实例触发 persistUnfinished
  app.exit(0)
} else {
  app.on('second-instance', () => {
    logger.info('app', 'app.second-instance', {})

    const window = BrowserWindow.getAllWindows()[0]

    if (!window) return

    if (window.isMinimized()) window.restore()

    window.show()
    window.focus()
  })

  app.whenReady().then(async () => {
    // Windows 任务栏分组与通知标识
    app.setAppUserModelId('com.lynusx.quickfetch')

    // macOS 的 Dock 图标不跟着窗口走，开发态默认是 Electron 的图标，这里显式覆盖
    if (process.platform === 'darwin' && !appIcon.isEmpty()) {
      app.dock?.setIcon(appIcon)
    }

    // 清理老版本遗留在 userData 根目录的 Chromium 缓存并迁移旧版历史目录结构
    const userDataDir = app.getPath('userData')
    await cleanupLegacyChromiumFiles(userDataDir)
    await migrateLegacyHistoryDirs(userDataDir)

    // 先按已落盘的开关初始化日志与外观（明暗主题与缩放），首屏窗口即按目标主题底色创建
    const settings = await readSettings().catch(() => null)
    initAppearanceService(
      settings?.preferences.appearance ?? DEFAULT_PREFERENCES.appearance,
      settings?.preferences.scale ?? DEFAULT_PREFERENCES.scale,
    )
    await initLogger({
      enabled: settings?.preferences.debugLogEnabled === true,
    })

    logger.info('app', 'app.ready', {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      userData: app.getPath('userData'),
      logDir: logger.dir,
      enabled: logger.isEnabled(),
      appliedCleanupMode,
    })

    // 上次进程被强杀时可能留下 settings.json.*.tmp，先清掉再开放读写
    await cleanupSettingsTempFiles()

    // 自动更新：启动后按设置延迟检查一次；免安装版只检查不安装
    initUpdateService(settings?.preferences ?? null)

    // 单点订阅配置落盘后的运行期联动（日志开关、主题、缩放、更新检查与历史条数裁剪）
    onSettingsChange(async (previous, next) => {
      if (
        next.preferences.debugLogEnabled !==
        previous.preferences.debugLogEnabled
      ) {
        if (next.preferences.debugLogEnabled) {
          logger.setEnabled(true)
          logger.info('settings', 'debug-log.changed', {
            enabled: true,
            source: 'settings-page',
          })
        } else {
          logger.info('settings', 'debug-log.changed', {
            enabled: false,
            source: 'settings-page',
          })
          logger.setEnabled(false)
        }
      }

      if (next.preferences.appearance !== previous.preferences.appearance) {
        applyThemeAppearance(next.preferences.appearance)
      }

      if (next.preferences.scale !== previous.preferences.scale) {
        rememberUiScale(next.preferences.scale)
      }

      if (
        next.preferences.updateAutoCheckEnabled !==
        previous.preferences.updateAutoCheckEnabled
      ) {
        applyUpdatePreferences(next.preferences)
      }

      if (next.historyLimit !== previous.historyLimit) {
        await getArchive().trim(next.historyLimit)
      }

      if (next.excelHistoryLimit !== previous.excelHistoryLimit) {
        await getExcelHistoryStore().trimRecords(next.excelHistoryLimit)
      }
    })

    registerIpcHandlers()
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('will-quit', () => {
    disposeUpdateService()
  })

  /** 退出流程只跑一次，第二次 app.quit() 直接放行 */
  let savedOnQuit = false

  /**
   * 退出前把还没跑完的扫描任务落盘。
   *
   * 一次扫描动辄几分钟，用户中途关窗口很常见；不拦一下的话，已经读到的
   * 几千张图会随着进程消失，重启后历史里干干净净，像是从没扫过。
   * 这里把当前进度按 interrupted 存进历史，重启后能看到「扫到哪儿了」，
   * 参数也在，点一下就能按原参数重扫。
   *
   * 写盘是异步的，必须先拦下这次退出；但也不能无限等 —— 磁盘卡住或记录
   * 特别大时最多等 3 秒，剩下的交给操作系统收尾。
   */
  app.on('before-quit', (event) => {
    // quitAndInstall 或存储空间清理重启时不再回写历史与日志
    if (isInstallingUpdate() || isRelaunchingForCleanup()) {
      if (isInstallingUpdate()) {
        logger.info('app', 'app.before-quit.update-install', {})
      }
      return
    }

    if (savedOnQuit) return

    savedOnQuit = true
    event.preventDefault()
    logger.info('app', 'app.before-quit', {})

    // 先藏窗口再写盘：让用户看到的是「关掉了」，而不是一个点不动的窗口
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.hide()
    }

    const timeout = new Promise<void>((resolve) => {
      setTimeout(resolve, 3000)
    })

    void Promise.race([
      Promise.all([persistUnfinished(), getExcelHistoryStore().flush()]),
      timeout,
    ])
      .catch((error: unknown) => {
        console.error('退出前保存扫描历史失败:', error)
        logger.error('app', 'persist-unfinished.failed', { error })
      })
      .then(() => {
        logger.info('app', 'app.quit', {})
        return logger.close(800)
      })
      .finally(() => app.quit())
  })
}
