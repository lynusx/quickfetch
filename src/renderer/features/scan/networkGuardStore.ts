import { create } from 'zustand'

import type { ScanCategory } from '@shared/ipc'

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
