import { normalize, resolve } from 'node:path'

import type {
  AppPreferences,
  CopyPlanPreview,
  CopyTaskParams,
  ScanCategory,
  ScannedImage,
  ScanTask,
} from '../../../shared/ipc'
import { canCopyScanStatus, isFinalScanStatus } from '../../../shared/ipc'
import { normalizeScanCategory } from '../../../shared/scanCategories'
import { loadFrom } from '../settings/load'
import { planPreview, selectCopyImages } from './copy'
import type { CopyLoadOptions } from './copy'

/**
 * 复制任务装配：目标目录归一化、扫描终态资格校验、同任务互斥拦截、
 * 选中机台过滤与负载档位组装。
 *
 * 与 `scanner/workspace.ts` 对称：把业务约束从 IPC 层下沉至此，
 * 让复制启动与预览的前置规则可以脱离 Electron 直接通过纯输入验证。
 */

export interface PrepareCopyPreviewInput {
  images: ScannedImage[]
  params: CopyTaskParams
  targetDir?: string
  /** 当前网络环境不满足时静默跳过远端 stat，避免后台预检卡住 */
  skipRemoteStat?: boolean
}

export const prepareCopyPreview = async ({
  images,
  params,
  targetDir,
  skipRemoteStat,
}: PrepareCopyPreviewInput): Promise<CopyPlanPreview> => {
  if (!images.length) {
    throw new Error('该任务没有可复制的图片，请重新扫描')
  }

  const target = targetDir?.trim() ? resolve(normalize(targetDir)) : undefined

  return planPreview(images, params, target, { skipRemoteStat })
}

export interface PrepareCopyTaskInput {
  taskId: string
  targetDir: string
  params: CopyTaskParams
  scanTask: Pick<ScanTask, 'status' | 'params'> | null
  images: ScannedImage[]
  hasActiveCopy: boolean
  preferences: AppPreferences
}

export interface PreparedCopyTask {
  scanTaskId: string
  targetDir: string
  params: CopyTaskParams
  images: ScannedImage[]
  category: ScanCategory
  load: CopyLoadOptions
}

export const prepareCopyTask = ({
  taskId,
  targetDir,
  params,
  scanTask,
  images,
  hasActiveCopy,
  preferences,
}: PrepareCopyTaskInput): PreparedCopyTask => {
  if (!targetDir || !targetDir.trim()) {
    throw new Error('请先选择复制目标目录')
  }

  if (!params.machines.length) {
    throw new Error('请至少勾选一个机台')
  }

  if (!scanTask) {
    throw new Error('扫描任务不存在或已过期，请重新扫描')
  }

  // 主进程是复制资格的最终口径：渲染层的按钮禁用可以被覆盖确认弹窗等入口绕过
  if (!canCopyScanStatus(scanTask.status)) {
    throw new Error(
      isFinalScanStatus(scanTask.status)
        ? '该扫描任务未正常完成，无法复制'
        : '扫描任务尚未结束，请完成或取消后再复制',
    )
  }

  if (hasActiveCopy) {
    throw new Error('该扫描任务已有复制任务在进行，请等待完成或取消')
  }

  if (!images.length) {
    throw new Error('该任务没有可复制的图片，请重新扫描')
  }

  const target = resolve(normalize(targetDir))
  const picked = selectCopyImages(images, params.machines)

  if (!picked.length) {
    throw new Error('所选机台在当前任务里没有图片，请重新勾选')
  }

  const profile = loadFrom(preferences)

  return {
    scanTaskId: taskId,
    targetDir: target,
    params,
    images,
    // 类别从主进程的扫描快照派生，不信任渲染层传值
    category: normalizeScanCategory(scanTask.params.category),
    load: {
      concurrency: profile.copyConcurrency,
      batchSize: profile.copyBatchSize,
    },
  }
}
