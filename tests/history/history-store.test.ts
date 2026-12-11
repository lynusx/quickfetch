import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  createHistoryStore,
  toTask,
} from '../../src/main/services/scanner/history'
import {
  SCAN_CATEGORIES,
  normalizeScanCategory,
} from '../../src/shared/scanCategories'
import type { ScanTask } from '../../src/shared/ipc'
import { describe, it } from 'vitest'
import { createTempDirFactory } from '../helpers/tempDir'

const makeTempDir = createTempDirFactory()

describe('历史记录 store', () => {
  const image = (index: number) => ({
    path: `A/EL/20261104/夜班/8/NG/x${index}.jpg`,
    absolutePath: `/tmp/x${index}.jpg`,
    name: `x${index}.jpg`,
    machine: 'A',
  })

  const task = (
    id: string,
    status: ScanTask['status'],
    images = 1,
    branches = [{ machine: 'A', status: 'hit', matchedDirs: 1, images }],
  ): ScanTask =>
    ({
      id,
      status,
      params: {
        category: 'el',
        machines: ['A'],
        date: '20261104',
        shift: '夜班',
        slots: ['8'],
        types: ['NG'],
      },
      progress: {
        phase: 'done',
        percent: 100,
        dirsScanned: 1,
        dirsHit: 1,
        dirsSkipped: 0,
        dirsUnreachable: 0,
        images,
        currentPath: '',
        detailsPending: 0,
        concurrency: 1,
        batchIndex: 1,
        batchTotal: 1,
        detailTotal: 1,
        detailDone: 1,
        machinesPending: 0,
        etaMs: 0,
      },
      branches,
      pauseReason: null,
      error: null,
      createdAt: 1,
      startedAt: 2,
      finishedAt: 3,
      totalImages: images,
      preview: [],
      elapsedMs: 1,
    }) as unknown as ScanTask

  it('历史 store: 资格判定、原子落盘与读取', async () => {
    const dir = await makeTempDir('qf-history-')
    const store = createHistoryStore(dir)

    await store.saveRecord(task('running', 'running'), [image(0)])
    assert.equal(
      existsSync(join(dir, 'running.json')),
      false,
      '运行中的任务不落盘',
    )

    await store.saveRecord(
      task('empty', 'canceled', 0, [
        { machine: 'A', status: 'skipped', matchedDirs: 0, images: 0 },
      ]),
      [],
    )
    assert.equal(
      existsSync(join(dir, 'empty.json')),
      false,
      '取消且没有诊断结论的任务不落盘',
    )

    await store.saveRecord(
      task('interrupted', 'running', 0, [
        { machine: 'A', status: 'skipped', matchedDirs: 0, images: 0 },
      ]),
      [],
      { interrupted: true },
    )

    const interrupted = await store.readRecord('interrupted')
    assert.equal(interrupted?.status, 'interrupted')
    assert.ok(interrupted?.finishedAt)

    await store.saveRecord(task('done', 'completed'), [image(0)])
    const records = await store.listRecords()
    assert.deepEqual(
      records.map((item) => item.id),
      ['done', 'interrupted'],
    )
    assert.equal((await store.listHistory())[0].category, 'el')
    assert.equal(
      existsSync(join(dir, 'done.json.summary.json')),
      true,
      '历史列表应优先读摘要 sidecar',
    )
  })

  it('历史 store: 裁剪只删最旧且保留条数生效', async () => {
    const dir = await makeTempDir('qf-history-trim-')
    const store = createHistoryStore(dir)

    for (const [index, id] of ['old', 'mid', 'new'].entries()) {
      const record = task(id, 'completed')
      record.createdAt = index + 1
      await store.saveRecord(record, [image(index)])
    }

    await store.trimRecords(2)
    const left = (await store.listRecords()).map((item) => item.id)
    assert.deepEqual(left, ['new', 'mid'])
  })

  it('历史 store: 恢复快照的预览上限与实时一致', async () => {
    const dir = await makeTempDir('qf-history-preview-')
    const store = createHistoryStore(dir)
    const images = Array.from({ length: 201 }, (_, index) => image(index))

    await store.saveRecord(task('preview', 'completed', 201), images)
    const record = await store.readRecord('preview')

    assert.ok(record)
    assert.equal(toTask(record).preview.length, 200)
    assert.equal(toTask(record).totalImages, 201)
  })

  it('类别归一化: 非法/缺省回落 el，合法值原样返回', async () => {
    for (const value of [undefined, null, '', 'unknown', 123, {}]) {
      assert.equal(normalizeScanCategory(value), 'el')
    }
    for (const category of SCAN_CATEGORIES) {
      assert.equal(normalizeScanCategory(category), category)
    }
  })

  it('历史读取: 老记录缺 category 时补成 el', async () => {
    const dir = await makeTempDir('qf-history-category-')
    const store = createHistoryStore(dir)
    const legacy = task('legacy', 'completed')

    delete legacy.params.category
    await store.saveRecord(legacy, [image(0)])

    const summary = (await store.listHistory()).find(
      (item) => item.id === 'legacy',
    )
    const record = await store.readRecord('legacy')

    assert.equal(summary?.category, 'el')
    assert.ok(record)
    assert.equal(toTask(record).params.category, 'el')
  })

  it('历史读取: 不认识的 category 回落 el', async () => {
    const dir = await makeTempDir('qf-history-category-bad-')
    const store = createHistoryStore(dir)
    const legacy = task('bad-category', 'completed')

    ;(legacy.params as { category?: string }).category = 'unknown'
    await store.saveRecord(legacy, [image(0)])

    const record = await store.readRecord('bad-category')

    assert.ok(record)
    assert.equal(toTask(record).params.category, 'el')
  })

  it('Excel 历史归档 (ADR-0006): 并发 updateFilter 与 rename 不互相覆盖且不重写主载荷', async () => {
    const { stat } = await import('node:fs/promises')
    const { createExcelHistoryStore } =
      await import('../../src/main/services/excel/history')
    const dir = await makeTempDir('qf-excel-history-')
    const store = createExcelHistoryStore(dir)

    const savedList = await store.saveRecord(
      {
        id: 'xl-1',
        fileName: 'report.xlsx',
        size: '12.00 KB',
        createdAt: 100,
        sheets: [
          { name: 'Sheet1', rowCount: 1, colCount: 1, data: [['A']] },
          { name: 'Sheet2', rowCount: 1, colCount: 1, data: [['B']] },
        ],
        filter: {
          sheetIndex: 0,
          selectedLines: ['L1'],
          selectedDefects: ['D1'],
          selectedProcesses: ['制绒'],
        },
      },
      10,
    )
    assert.equal(savedList.length, 1)

    const mainPath = join(dir, 'xl-1.json')
    const beforeMtime = (await stat(mainPath)).mtimeMs

    // 并发触发 updateFilter 与 renameRecord：串行写锁保证两者均生效且互不覆盖
    await Promise.all([
      store.updateFilter('xl-1', {
        sheetIndex: 1,
        selectedLines: ['L2'],
        selectedDefects: ['D2'],
        selectedProcesses: ['钝化'],
      }),
      store.renameRecord('xl-1', '夜班复核表'),
    ])

    const afterMtime = (await stat(mainPath)).mtimeMs
    assert.equal(afterMtime, beforeMtime, '改筛选与重命名不应重写主载荷 .json')

    const loaded = await store.readRecord('xl-1')
    assert.ok(loaded)
    assert.equal(loaded.name, '夜班复核表')
    assert.equal(loaded.filter.sheetIndex, 1)
    assert.deepEqual(loaded.filter.selectedProcesses, ['钝化'])

    const listed = await store.listHistory()
    assert.equal(listed[0].name, '夜班复核表')
    assert.equal(listed[0].activeSheetName, 'Sheet2')

    // 路径穿越防护
    assert.equal(await store.readRecord('../evil'), null)
    assert.equal(await store.renameRecord('../evil', 'bad'), false)
  })
})
