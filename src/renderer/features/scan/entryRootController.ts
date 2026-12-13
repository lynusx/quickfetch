import {
  selectCategoryConfig,
  selectCategoryError,
  useSettingsStore,
} from '@/features/settings/settingsStore'
import type {
  DirectoryInfo,
  EntrySetupResult,
  ScanCategory,
} from '@shared/ipc'
import { SCAN_CATEGORY_LABEL } from '@shared/scanCategories'
import {
  formatEntryRefreshToast,
  guardCategoryAction,
} from './networkGuardStore'
import type { CategoryNetworkAction } from './networkGuardStore'
import { scanStoreOf } from './stores/scanStore'

export interface EntryRootCategoryConfig {
  placeholder: string
  pickTitle: string
  hint: string
}

export const ENTRY_ROOT_CATEGORY_CONFIG: Record<
  ScanCategory,
  EntryRootCategoryConfig
> = {
  lxt: {
    placeholder: 'D:\\快捷方式\\力禧特',
    pickTitle: '选择力禧特快捷方式入口目录',
    hint: '每个含 .lnk 的子目录识别为一个厂区，机台地址来自快捷方式目标。',
  },
  pl: {
    placeholder: 'D:\\快捷方式\\利珀',
    pickTitle: '选择利珀快捷方式入口目录',
    hint: '每个含 .lnk 的子目录识别为一个厂区，机台地址来自快捷方式目标。',
  },
  aoi: {
    placeholder: 'D:\\快捷方式\\森标-在线AOI',
    pickTitle: '选择森标 AOI 快捷方式入口目录',
    hint: '每个含 .lnk 的子目录识别为一个厂区，机台地址来自快捷方式目标。',
  },
  el: {
    placeholder: '\\\\10.108.164.2\\qj-dc-el\\DC',
    pickTitle: '选择 EL 入口目录',
    hint: '目录层级需为 <机台>/EL/<日期>/<班次>/<时段>/<类型>。',
  },
}

export interface EntryRootToastMessage {
  title: string
  message: string
  type: 'info' | 'error'
}

export type EntryRootActionResult =
  | {
      status: 'ok'
      kind: 'saved' | 'refreshed' | 'cleared'
      toast: EntryRootToastMessage
      pickedPath?: string
    }
  | { status: 'blocked' | 'cancelled' | 'noop' }
  | {
      status: 'error'
      toast: EntryRootToastMessage | null
      error: string | null
    }

export interface EntryRootActionOptions {
  /** 工作区态无行内 Alert：失败时读取并清理 store 报错，同时返回错误 Toast 供界面弹出 */
  consumeErrorForToast?: boolean
  /** 系统目录框选中路径后、开始识别前回调（供引导卡立即回显输入框草稿） */
  onPicked?: (path: string) => void
}

export interface EntryRootControllerDeps {
  guardAction: (
    category: ScanCategory,
    action: CategoryNetworkAction,
  ) => Promise<boolean>
  pickDirectory: (options?: {
    title?: string
    defaultPath?: string
  }) => Promise<DirectoryInfo | null>
  getEntryRoot: (category: ScanCategory) => string | null
  getCategoryError: (category: ScanCategory) => string | null
  clearCategoryError: (category: ScanCategory) => void
  setupEntry: (
    category: ScanCategory,
    entryRoot: string,
  ) => Promise<EntrySetupResult | null>
  refreshEntry: (category: ScanCategory) => Promise<EntrySetupResult | null>
  clearEntry: (category: ScanCategory) => Promise<boolean>
  /** 清空入口目录成功时的原子联动：重置对应品类的扫描任务与错误 */
  resetScanState: (category: ScanCategory) => void
}

/**
 * 品类入口目录编排控制器（可注入 fake adapter 在 Node + Vitest 下直接验证）：
 * 统一串联前置网络守卫、系统目录选择、配置落盘识别、错误分流与清空联动重置扫描态。
 */
export const createEntryRootController = (deps: EntryRootControllerDeps) => {
  const buildErrorResult = (
    category: ScanCategory,
    title: string,
    consumeErrorForToast = false,
  ): EntryRootActionResult => {
    const latestError = deps.getCategoryError(category)
    if (consumeErrorForToast && latestError) {
      deps.clearCategoryError(category)
      return {
        status: 'error',
        error: latestError,
        toast: { title, message: latestError, type: 'error' },
      }
    }
    return { status: 'error', error: latestError, toast: null }
  }

  const clearEntryRoot = async (
    category: ScanCategory,
    options?: Pick<EntryRootActionOptions, 'consumeErrorForToast'>,
  ): Promise<EntryRootActionResult> => {
    const ok = await deps.clearEntry(category)
    if (!ok) {
      return buildErrorResult(
        category,
        '移除当前目录失败',
        options?.consumeErrorForToast,
      )
    }

    deps.resetScanState(category)
    return {
      status: 'ok',
      kind: 'cleared',
      toast: {
        title: '已移除当前目录',
        message: `${SCAN_CATEGORY_LABEL[category]} 已回到未配置状态`,
        type: 'info',
      },
    }
  }

  const pickEntryRoot = async (
    category: ScanCategory,
    options?: EntryRootActionOptions,
  ): Promise<EntryRootActionResult> => {
    if (!(await deps.guardAction(category, 'setup-entry'))) {
      return { status: 'blocked' }
    }

    const currentRoot = deps.getEntryRoot(category)
    const picked = await deps.pickDirectory({
      title: ENTRY_ROOT_CATEGORY_CONFIG[category].pickTitle,
      defaultPath: currentRoot ?? undefined,
    })
    if (!picked) {
      return { status: 'cancelled' }
    }

    options?.onPicked?.(picked.path)
    const result = await deps.setupEntry(category, picked.path)
    if (!result) {
      return buildErrorResult(
        category,
        '更换入口目录失败',
        options?.consumeErrorForToast,
      )
    }

    const toast = formatEntryRefreshToast(category, result, {
      changedPath: picked.path,
      fallbackPath: currentRoot,
    })
    return {
      status: 'ok',
      kind: 'saved',
      pickedPath: picked.path,
      toast: { ...toast, type: 'info' },
    }
  }

  const commitEntryRoot = async (
    category: ScanCategory,
    rawPath: string,
    options?: Pick<EntryRootActionOptions, 'consumeErrorForToast'>,
  ): Promise<EntryRootActionResult> => {
    const trimmed = rawPath.trim()
    const currentRoot = deps.getEntryRoot(category)

    if (!trimmed) {
      if (deps.getCategoryError(category)) {
        deps.clearCategoryError(category)
      }
      if (!currentRoot) return { status: 'noop' }
      return clearEntryRoot(category, options)
    }

    if (trimmed === (currentRoot ?? '')) {
      return { status: 'noop' }
    }

    if (!(await deps.guardAction(category, 'setup-entry'))) {
      return { status: 'blocked' }
    }

    const result = await deps.setupEntry(category, trimmed)
    if (!result) {
      return buildErrorResult(
        category,
        '保存入口目录失败',
        options?.consumeErrorForToast,
      )
    }

    const toast = formatEntryRefreshToast(category, result, {
      changedPath: trimmed,
      fallbackPath: currentRoot,
    })
    return {
      status: 'ok',
      kind: 'saved',
      pickedPath: trimmed,
      toast: { ...toast, type: 'info' },
    }
  }

  const refreshEntryRoot = async (
    category: ScanCategory,
    options?: Pick<EntryRootActionOptions, 'consumeErrorForToast'>,
  ): Promise<EntryRootActionResult> => {
    if (!(await deps.guardAction(category, 'refresh-entry'))) {
      return { status: 'blocked' }
    }

    const currentRoot = deps.getEntryRoot(category)
    const result = await deps.refreshEntry(category)
    if (!result) {
      return buildErrorResult(
        category,
        '刷新机台列表失败',
        options?.consumeErrorForToast,
      )
    }

    const toast = formatEntryRefreshToast(category, result, {
      fallbackPath: currentRoot,
    })
    return {
      status: 'ok',
      kind: 'refreshed',
      toast: { ...toast, type: 'info' },
    }
  }

  return {
    pickEntryRoot,
    commitEntryRoot,
    refreshEntryRoot,
    clearEntryRoot,
  }
}

export type EntryRootController = ReturnType<typeof createEntryRootController>

/** 渲染层默认单例：绑定真实 Electron IPC、网络守卫与 Zustand stores */
export const entryRootController = createEntryRootController({
  guardAction: guardCategoryAction,
  pickDirectory: (options) => window.electronAPI.pickDirectory(options),
  getEntryRoot: (category) =>
    selectCategoryConfig(category)(useSettingsStore.getState()).entryRoot,
  getCategoryError: (category) =>
    selectCategoryError(category)(useSettingsStore.getState()),
  clearCategoryError: (category) =>
    useSettingsStore.getState().clearError(category),
  setupEntry: (category, entryRoot) =>
    useSettingsStore.getState().setupEntry(category, entryRoot),
  refreshEntry: (category) =>
    useSettingsStore.getState().refreshEntry(category),
  clearEntry: (category) => useSettingsStore.getState().clearEntry(category),
  resetScanState: (category) => {
    const store = scanStoreOf(category).getState()
    store.setTask(null)
    store.setError(null)
  },
})
