import { useEffect, useRef } from 'react'

import type { UpdatePhase } from '@shared/ipc'
import { useToast } from '@/hooks/useToast'
import { useUpdateStore } from './updateStore'

/**
 * 全局只挂一次：拉取初始状态并订阅主进程推送。
 *
 * 发现新版本时弹一次 toast；自动检查失败不弹（设置页保留错误），
 * 手动检查的失败由设置页自己根据返回值提示。
 */
export const useUpdateBridge = (): void => {
  const load = useUpdateStore((store) => store.load)
  const applyState = useUpdateStore((store) => store.applyState)
  const phase = useUpdateStore((store) => store.state?.phase)
  const installMode = useUpdateStore((store) => store.state?.installMode)
  const lastCheckManual = useUpdateStore(
    (store) => store.state?.lastCheckManual,
  )
  const availableVersion = useUpdateStore(
    (store) => store.state?.availableVersion,
  )
  const { showToast } = useToast()
  const previousPhase = useRef<UpdatePhase | null>(null)

  useEffect(() => {
    void load()

    return window.electronAPI.onUpdateState(applyState)
  }, [load, applyState])

  useEffect(() => {
    // 安装版启动自动检查发现新版本后会立即静默下载，不在 available 阶段打扰；
    // 仅免安装版或用户手动检查时在 available 阶段提醒。
    if (
      phase === 'available' &&
      previousPhase.current !== 'available' &&
      (installMode === 'portable' || lastCheckManual)
    ) {
      showToast(
        '发现新版本',
        `v${availableVersion ?? ''} 可用，可在设置 → 更新中处理`,
        'info',
      )
    }

    // 静默或手动下载就绪后，统一提示用户重启安装
    if (phase === 'downloaded' && previousPhase.current !== 'downloaded') {
      showToast(
        '更新已就绪',
        `v${availableVersion ?? ''} 已下载完成，可在设置 → 更新中重启安装`,
        'success',
      )
    }

    previousPhase.current = phase ?? null
  }, [phase, installMode, lastCheckManual, availableVersion, showToast])
}
