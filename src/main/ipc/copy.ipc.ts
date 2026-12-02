import { shell } from 'electron'

import type {
  CopyPlanPreview,
  CopyTask,
  CopyTaskParams,
} from '../../shared/ipc'
import {
  getActiveCopyForScan,
  getCopyRunner,
  prepareCopyPreview,
  prepareCopyTask,
  startCopy,
} from '../services/copy'
import { getArchive } from '../services/scanner'
import { readSettings } from '../services/settings'
import { toFsPath } from '../utils/pathx'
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
      const images = await getArchive().images(taskId)
      return prepareCopyPreview({ images, params, targetDir })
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
      const result = await shell.openPath(toFsPath(targetDir))
      return result ? result : null
    },
  )
}
