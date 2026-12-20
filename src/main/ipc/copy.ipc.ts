import { shell } from 'electron'

import type {
  CopyPlanPreview,
  CopyTask,
  CopyTaskParams,
} from '../../shared/ipc'
import { normalizeScanCategory } from '../../shared/scanCategories'
import {
  getActiveCopyForScan,
  getCopyRunner,
  prepareCopyPreview,
  prepareCopyTask,
  startCopy,
} from '../services/copy'
import { getArchive } from '../services/scanner'
import { readSettings } from '../services/settings'
import { checkCategoryNetwork } from '../utils/networkEnv'
import { handle } from './handle'

const requireCopyRunner = (copyId: string) => {
  const runner = getCopyRunner(copyId)

  if (!runner) {
    throw new Error('复制任务不存在或已被清理，请重新开始复制')
  }

  return runner
}

export const registerCopyIpc = (): void => {
  handle(
    'previewCopyPlan',
    async (
      _event,
      taskId: string,
      params: CopyTaskParams,
      targetDir?: string,
    ): Promise<CopyPlanPreview> => {
      const [scanTask, images] = await Promise.all([
        getArchive().load(taskId),
        getArchive().images(taskId),
      ])
      const skipRemoteStat = scanTask
        ? !(
            await checkCategoryNetwork(
              normalizeScanCategory(scanTask.params.category),
            )
          ).ok
        : false

      return prepareCopyPreview({ images, params, targetDir, skipRemoteStat })
    },
  )

  handle(
    'startCopyTask',
    async (
      _event,
      taskId: string,
      targetDir: string,
      params: CopyTaskParams,
    ): Promise<CopyTask> => {
      const [scanTask, images, settings] = await Promise.all([
        getArchive().load(taskId),
        getArchive().images(taskId),
        readSettings(),
      ])

      const prepared = prepareCopyTask({
        taskId,
        targetDir,
        params,
        scanTask,
        images,
        hasActiveCopy: Boolean(getActiveCopyForScan(taskId)),
        preferences: settings.preferences,
      })

      return startCopy(prepared)
    },
  )

  handle('pauseCopyTask', (_event, copyId: string) =>
    requireCopyRunner(copyId).pause(),
  )

  handle('resumeCopyTask', (_event, copyId: string) =>
    requireCopyRunner(copyId).resume(),
  )

  handle('cancelCopyTask', (_event, copyId: string) =>
    requireCopyRunner(copyId).cancel(),
  )

  handle('retryCopyFailures', (_event, copyId: string) =>
    requireCopyRunner(copyId).retry(),
  )

  handle(
    'getCopyTask',
    (_event, copyId: string) => getCopyRunner(copyId)?.snapshot() ?? null,
  )

  handle(
    'revealCopyTarget',
    async (_event, targetDir: string): Promise<string | null> => {
      // shell.openPath 调 Windows Explorer，不接受 \\?\ 设备前缀，传入常规路径
      const result = await shell.openPath(targetDir)
      return result ? result : null
    },
  )
}
