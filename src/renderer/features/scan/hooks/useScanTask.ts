import { useCallback, useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { isFinalScanStatus } from '@shared/ipc'
import type {
  ScanCategory,
  ScanTask,
  ScanTaskParams,
  ScanTaskStatus,
} from '@shared/ipc'
import {
  SCAN_CATEGORY_LABEL,
  normalizeScanCategory,
} from '@shared/scanCategories'
import { useSettingsStore } from '@/features/settings/settingsStore'
import { guardCategoryAction } from '../networkGuardStore'
import {
  scanStoreOf,
  useAoiScanStore,
  useElScanStore,
  useLxtScanStore,
  usePlScanStore,
} from '../stores/scanStore'
import { formatDuration } from '@/utils/common'
import { toErrorMessage } from '@/utils/error'

interface UseScanTaskProps {
  category: ScanCategory
  showToast: (
    title: string,
    message: string,
    type: 'success' | 'error' | 'info',
  ) => void
  /** 由页面自己从各自的筛选 store 里取，两类扫描的参数来源不同 */
  getParams: () => Omit<ScanTaskParams, 'category'>
}

const isBusy = (status: ScanTaskStatus | undefined): boolean =>
  status === 'pending' || status === 'running' || status === 'paused'

/**
 * 扫描任务的生命周期：创建 → 启动 → 暂停/恢复/取消。
 *
 * 进度不通过 invoke 的返回值传递，而是订阅主进程推送的整份任务快照，
 * 这样即使页面切走再回来，状态依然是最新的。
 *
 * 两个类别各有独立的 scanStore：EL 的结果只进 EL 的 store，力禧特的只进
 * 力禧特的 store，切页面不会把上一类的进度/结果带过来。主进程广播的是
 * 所有类别的任务，订阅回调按 category 过滤后再落对应 store。
 *
 * 仍然全局互斥：同一时刻只允许一个类别的任务在跑，另一页按钮置灰并提示。
 * 45 台力禧特可能跑十几分钟，允许并行时两张网的读取会互相拖累。
 */
export const useScanTask = ({
  category,
  showToast,
  getParams,
}: UseScanTaskProps) => {
  const store = scanStoreOf(category)

  const { task, creating, error, setTask, setCreating, setError } = store(
    useShallow((state) => ({
      task: state.task,
      creating: state.creating,
      error: state.error,
      setTask: state.setTask,
      setCreating: state.setCreating,
      setError: state.setError,
    })),
  )
  const [acting, setActing] = useState(false)

  const toastRef = useRef(showToast)
  const paramsRef = useRef(getParams)

  // 在 effect 里刷新，而不是渲染期直接赋值：渲染期写 ref 会被
  // react-hooks/refs 判定为副作用，且并发渲染下可能写到被丢弃的那次渲染上
  useEffect(() => {
    toastRef.current = showToast
    paramsRef.current = getParams
  })

  useEffect(() => {
    // 页面切走再回来时，用当前状态作为基线，避免重复弹出「扫描完成」
    let previousStatus: ScanTaskStatus | null =
      store.getState().task?.status ?? null

    const apply = (next: ScanTask): void => {
      // 广播里混着两个类别的任务，只处理本类别的
      if (normalizeScanCategory(next.params.category) !== category) return

      const current = store.getState().task

      // 切换任务后旧任务的推送可能还在路上，按 id 过滤
      if (current && current.id !== next.id) return

      store.getState().setTask(next)

      if (next.status !== previousStatus) {
        // 0 图诊断、断网暂停与失败均由 ScanTaskPanel 常驻 Callout 承接，不再重复弹 Toast
        if (next.status === 'completed' && next.totalImages > 0) {
          toastRef.current(
            '扫描完成',
            `共 ${next.totalImages} 张图片，用时 ${formatDuration(next.elapsedMs)}`,
            'success',
          )
        }
        // 力禧特 / 利珀扫描期间新探测到的共享名由主进程在终态前落盘，
        // 终态到达后强刷一次 settingsStore，让机台下拉树 hover 立即展示 \\IP\共享名
        if (
          isFinalScanStatus(next.status) &&
          (category === 'lxt' || category === 'pl')
        ) {
          void useSettingsStore.getState().load({ force: true })
        }
      }

      previousStatus = next.status
    }

    // 主进程在 start / pause / resume / cancel / finish 等状态迁移时均走强制推送，
    // 切页补拉由下方 effect 承担，不再需要 2s 轮询 scan:get
    return window.electronAPI.onScanTaskUpdate(apply)
  }, [category, store])

  // 重新进入页面时补一次同步，避免错过订阅空窗期的状态变更
  useEffect(() => {
    const current = store.getState().task
    if (!current) return

    void window.electronAPI
      .getScanTask(current.id)
      .then((latest) => {
        if (
          latest &&
          store.getState().task?.id === current.id &&
          normalizeScanCategory(latest.params.category) === category
        ) {
          store.getState().setTask(latest)
          if (
            latest.status !== current.status &&
            isFinalScanStatus(latest.status) &&
            (category === 'lxt' || category === 'pl')
          ) {
            void useSettingsStore.getState().load({ force: true })
          }
        }
      })
      .catch(() => undefined)
  }, [category, store])

  const start = useCallback(async () => {
    if (!(await guardCategoryAction(category, 'scan'))) return

    setError(null)
    setCreating(true)

    try {
      const created = await window.electronAPI.createScanTask({
        ...paramsRef.current(),
        category,
      })

      // 创建瞬间就落到 store，进度条立即从 0% 开始，不等第一个进度事件
      setTask(created)

      const running = await window.electronAPI.startScanTask(created.id)
      setTask(running)
    } catch (cause) {
      const message = toErrorMessage(cause, '创建扫描任务失败')

      // 启动失败由页内红色 Callout 承接，不重复弹 Toast
      setError(message)
    } finally {
      setCreating(false)
    }
  }, [category, setTask, setCreating, setError])

  const runControl = useCallback(
    async (action: (id: string) => Promise<ScanTask>, label: string) => {
      if (!task || acting) return
      setActing(true)
      try {
        setTask(await action(task.id))
      } catch (cause) {
        toastRef.current(
          `${label}失败`,
          toErrorMessage(cause, `${label}扫描任务失败`),
          'error',
        )
      } finally {
        setActing(false)
      }
    },
    [task, acting, setTask],
  )

  const pause = useCallback(
    () => runControl((id) => window.electronAPI.pauseScanTask(id), '暂停'),
    [runControl],
  )

  const resume = useCallback(async () => {
    if (!(await guardCategoryAction(category, 'scan'))) return
    await runControl((id) => window.electronAPI.resumeScanTask(id), '继续')
  }, [category, runControl])

  const cancel = useCallback(
    () => runControl((id) => window.electronAPI.cancelScanTask(id), '取消'),
    [runControl],
  )

  const busy = isBusy(task?.status)

  /**
   * 别的类别正在扫。全局互斥：另一页的按钮要置灰并说明在扫什么，
   * 而不是允许点下去再报错。
   * 在 selector 内直接派生原始字符串，避免后台扫描进度（percent/dirsScanned/etaMs）每次推送
   * 触发当前活跃标签页整页重渲染。
   */
  const selectOtherBusyLabel = (
    target: ScanCategory,
    state: { task: ScanTask | null },
  ): string | null => {
    if (target === category || !state.task || !isBusy(state.task.status)) {
      return null
    }
    const doneBranches = state.task.branches.filter(
      (branch) => branch.status !== 'skipped',
    ).length
    return `正在扫描 ${
      SCAN_CATEGORY_LABEL[normalizeScanCategory(state.task.params.category)]
    }（${doneBranches}/${state.task.branches.length} 台），完成后再开始`
  }

  const elOtherLabel = useElScanStore((state) =>
    selectOtherBusyLabel('el', state),
  )
  const lxtOtherLabel = useLxtScanStore((state) =>
    selectOtherBusyLabel('lxt', state),
  )
  const plOtherLabel = usePlScanStore((state) =>
    selectOtherBusyLabel('pl', state),
  )
  const aoiOtherLabel = useAoiScanStore((state) =>
    selectOtherBusyLabel('aoi', state),
  )

  const otherLabel =
    elOtherLabel ?? lxtOtherLabel ?? plOtherLabel ?? aoiOtherLabel

  return {
    task,
    creating,
    acting,
    error,
    busy,
    otherLabel,
    start,
    pause,
    resume,
    cancel,
  }
}
