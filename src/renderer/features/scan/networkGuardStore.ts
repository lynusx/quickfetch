import { create } from 'zustand'

import type { EntrySetupResult, ScanCategory } from '@shared/ipc'

export type CategoryNetworkAction =
  | 'setup-entry'
  | 'refresh-entry'
  | 'scan'
  | 'copy'
  | 'reprobe'

/**
 * ADR-0001 品类 × 动作前置网络守卫策略表（唯一真相）：
 * - EL：所有依赖共享盘的动作均需办公网络（非 JA-PDA 且已联网）；
 * - 其余三类（AOI / 力禧特EL / 利珀PL）：配置本地快捷方式入口不拦截；
 *   刷新入口时仅力禧特EL / 利珀PL 需探测共享（拦截），森标 AOI 仅读本地 `.lnk`（不拦截）；
 *   扫描、复制与共享重探均需质量专用内网（JA-PDA）。
 */
export const requiresNetworkGuard = (
  category: ScanCategory,
  action: CategoryNetworkAction,
): boolean => {
  if (category === 'el') return true
  if (action === 'setup-entry') return false
  if (action === 'refresh-entry') return category !== 'aoi'
  return true
}

/** 统一格式化入口目录识别/刷新后的 Toast 标题与内容 */
export const formatEntryRefreshToast = (
  category: ScanCategory,
  result: EntrySetupResult,
  options?: { changedPath?: string; fallbackPath?: string | null },
): { title: string; message: string } => {
  if (category === 'el') {
    return {
      title: options?.changedPath ? '入口目录已更新' : '机台已重新识别',
      message:
        options?.changedPath ??
        result.settings.categories.el.entryRoot ??
        options?.fallbackPath ??
        '',
    }
  }

  const parts: string[] = []
  if (result.added) parts.push(`${result.added} 台新增`)
  if (result.removed) parts.push(`${result.removed} 台已从入口移除`)
  if (result.relocated) parts.push(`${result.relocated} 台位置已更新`)

  return {
    title: '机台识别完成',
    message: parts.join('，') || '机台列表无变化',
  }
}

interface NetworkGuardState {
  opened: boolean
  title: string
  message: string
  open: (title: string, message: string) => void
  close: () => void
}

export const useNetworkGuardStore = create<NetworkGuardState>((set) => ({
  opened: false,
  title: '',
  message: '',
  open: (title, message) => set({ opened: true, title, message }),
  close: () => set({ opened: false }),
}))

/**
 * 执行指定品类的前置网络校验（见 ADR-0001）。
 * 不满足条件时弹出提示弹窗并返回 false，由调用方拦截后续动作。
 */
export const ensureCategoryNetwork = async (
  category: ScanCategory,
): Promise<boolean> => {
  const checkNetwork = window.electronAPI?.checkNetwork
  if (typeof checkNetwork !== 'function') return true

  try {
    const result = await checkNetwork(category)
    if (result.ok) return true

    useNetworkGuardStore
      .getState()
      .open(
        result.title ?? '网络环境不满足条件',
        result.message ?? '请先切换到正确的网络后再重试。',
      )
    return false
  } catch {
    return true
  }
}

/** 按 ADR-0001 策略表执行品类动作前置网络守卫 */
export const guardCategoryAction = async (
  category: ScanCategory,
  action: CategoryNetworkAction,
): Promise<boolean> => {
  if (!requiresNetworkGuard(category, action)) return true
  return ensureCategoryNetwork(category)
}
