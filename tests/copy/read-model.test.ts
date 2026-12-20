import assert from 'node:assert/strict'
import {
  copyTaskMatchesCategory,
  deriveCopyReadModel,
  previewSizeLabel,
  previewSizeNumeric,
} from '../../src/renderer/features/copy/copyReadModel'
import {
  formatFileSize,
  formatTransferSpeed,
} from '../../src/renderer/utils/common'
import { branchSummary } from '../../src/renderer/features/scan/components/scanStatus'
import type {
  CopyPlanPreview,
  CopyTask,
  ScanBranch,
  ScanTask,
} from '../../src/shared/ipc'
import { canCopyScanStatus } from '../../src/shared/ipc'
import { copyStoreOf } from '../../src/renderer/features/copy/copyStore'
import { describe, it } from 'vitest'

describe('复制 read model', () => {
  const copyTask = (status: CopyTask['status']): CopyTask =>
    ({
      id: 'copy-1',
      scanTaskId: 'scan-1',
      category: 'el',
      status,
      progress: {
        status,
        copied: 5,
        total: 10,
        copyTotal: 10,
        failed: 1,
        batchIndex: 1,
        batchTotal: 1,
        targetDir: '/old',
        layout: 'flat',
        renamed: 0,
        alreadyExists: 1,
        skipped: 1,
        conflict: 'skip',
        totalBytes: 0,
        copiedBytes: 0,
        failedBytes: 0,
        bytesPerSecond: 0,
        sizeUnknown: 0,
        currentPath: '',
        startedAt: 1,
        finishedAt: null,
        pausedMs: 0,
        elapsedMs: 1,
        etaMs: null,
      },
      error: null,
      failures: [],
      manifestPath: null,
    }) as unknown as CopyTask

  const scanTask = (status: string, totalImages = 20) =>
    ({ status, totalImages }) as unknown as ScanTask

  const input = {
    task: copyTask('running'),
    scanTask: scanTask('completed'),
    machines: ['A'],
    machineStats: [
      { machine: 'A', images: 10 },
      { machine: 'B', images: 5 },
    ],
    targetDir: '/new',
    busy: false,
  }

  it('复制 read model: done / percent / 有效目录只算一次', async () => {
    const running = deriveCopyReadModel(input)

    assert.equal(running.done, 8)
    assert.equal(running.percent, 80)
    assert.equal(running.selectedCount, 1)
    assert.equal(running.allSelected, false)
    assert.equal(running.pickedCount, 10)
    assert.equal(running.running, true)
    assert.equal(running.activeDir, '/old', '运行中以任务实际目录为准')

    const completed = deriveCopyReadModel({
      ...input,
      task: copyTask('completed'),
    })
    assert.equal(completed.finished, true)
    assert.equal(completed.running, false)
    assert.equal(completed.activeDir, '/new', '结束后优先显示新选目录')
    assert.equal(completed.revealDir, completed.activeDir, '显示哪个就打开哪个')
  })

  it('复制 read model: canCopy 只看扫描、勾选、目录与忙碌', async () => {
    assert.equal(deriveCopyReadModel(input).canCopy, true)

    assert.equal(
      deriveCopyReadModel({ ...input, busy: true }).canCopy,
      false,
      '请求在路上时不能重复点',
    )
    assert.equal(
      deriveCopyReadModel({ ...input, scanTask: scanTask('failed') }).canCopy,
      false,
      '扫描失败没有可复制的图',
    )
    assert.equal(
      deriveCopyReadModel({ ...input, scanTask: scanTask('running') }).canCopy,
      false,
      '扫描还没结束',
    )
    assert.equal(
      deriveCopyReadModel({ ...input, scanTask: scanTask('completed', 0) })
        .canCopy,
      false,
      '一张图都没有',
    )
    assert.equal(
      deriveCopyReadModel({ ...input, machines: [] }).canCopy,
      false,
      '没勾机台',
    )
    assert.equal(
      deriveCopyReadModel({ ...input, task: null, targetDir: '' }).canCopy,
      false,
      '没选目标目录',
    )
    assert.equal(
      deriveCopyReadModel({ ...input, scanTask: scanTask('canceled') }).canCopy,
      true,
      '取消的扫描已读到的图片仍可复制',
    )
    assert.equal(
      deriveCopyReadModel({ ...input, scanTask: scanTask('interrupted') })
        .canCopy,
      true,
      '退出抢救的历史结果仍可复制',
    )
    assert.equal(
      deriveCopyReadModel({ ...input, scanTask: scanTask('failed') }).canCopy,
      false,
      '失败的扫描不参与复制',
    )
    for (const status of ['pending', 'paused', 'running']) {
      assert.equal(
        deriveCopyReadModel({ ...input, scanTask: scanTask(status) }).canCopy,
        false,
        `${status} 不是可复制终态`,
      )
    }
    assert.equal(
      deriveCopyReadModel({ ...input, scanTask: null }).canCopy,
      false,
      '没有扫描任务',
    )

    for (const status of ['completed', 'canceled', 'interrupted'] as const) {
      assert.equal(canCopyScanStatus(status), true)
    }
    for (const status of ['pending', 'running', 'paused', 'failed'] as const) {
      assert.equal(canCopyScanStatus(status), false)
    }
  })

  it('复制 read model: 复制快照按类别隔离', async () => {
    const elTask = copyTask('running')
    const lxtTask = { ...elTask, id: 'copy-2', category: 'lxt' as const }

    assert.equal(copyTaskMatchesCategory('el', elTask), true)
    assert.equal(copyTaskMatchesCategory('el', lxtTask), false)

    const el = copyStoreOf('el')
    el.getState().setTask(elTask)
    el.getState().patchTask(lxtTask)
    assert.equal(
      el.getState().task?.id,
      'copy-1',
      '跨类别 patch 不能写进 el store',
    )

    const lxt = copyStoreOf('lxt')
    lxt.getState().setTask(elTask)
    assert.equal(lxt.getState().task, null, 'setTask 也要挡住别的类别')

    lxt.getState().setTask(lxtTask)
    lxt.getState().patchTask({ ...lxtTask, status: 'completed' })
    assert.equal(lxt.getState().task?.status, 'completed')

    el.getState().reset()
    lxt.getState().reset()
  })

  it('体积与网速格式化: 统一 B / KB / MB / GB 单位，与扫描表及复制预估一致', () => {
    assert.equal(formatFileSize(0), '0 B')
    assert.equal(formatFileSize(5), '5 B')
    assert.equal(formatFileSize(73_400), '71.68 KB')
    assert.equal(formatFileSize(369_394), '360.74 KB')
    assert.equal(formatFileSize(2 * 1024 * 1024), '2.00 MB')
    assert.equal(formatFileSize(1.5 * 1024 * 1024 * 1024), '1.50 GB')
    assert.equal(formatTransferSpeed(45.49 * 1024 * 1024), '45.49 MB/s')

    const preview: CopyPlanPreview = {
      machines: ['A'],
      total: 20,
      perMachine: [{ machine: 'A', images: 20 }],
      folders: [],
      conflicts: 0,
      totalBytes: 369_394,
      sizeUnknown: 0,
    }
    assert.equal(previewSizeLabel(preview, false), '360.74 KB')
    assert.deepEqual(previewSizeNumeric(preview), {
      value: 360.74,
      unit: 'KB',
      decimals: 2,
    })

    const lxtMissingRoot: ScanBranch = {
      machine: '东区/3A',
      status: 'unreachable',
      unreachableReason: 'share',
      missingName: 'A-01-B',
      matchedDirs: 0,
      images: 0,
    }
    assert.deepEqual(branchSummary(lxtMissingRoot), {
      statusText: 'A-01-B 目录不存在',
      imagesText: '—',
    })
  })
})
