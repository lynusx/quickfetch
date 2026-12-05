/**
 * 逻辑级回归测试：直接跑真实的扫描/复制模块，不启动 Electron。
 *
 * 现场问题的根因大多在「错误码 → 状态」「同名判定」「文案覆盖」这几处判断上，
 * 这些都不依赖 Electron，可以在 Linux 上用真实目录树验证。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  mkdir as mkdirP,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'

import { buildExcelExportFileName } from '../src/shared/excelExport'
import { buildStyledExcelBuffer } from '../src/main/services/excel/export'
import { readExcelBuffer } from '../src/main/services/excel/read'

import { readDirSafe } from '../src/main/services/scanner/fsx'
import {
  classifyFailureStatuses,
  classifyReadStatus,
  describeAccessError,
  describeLeafFailure,
  describePrefixFailure,
} from '../src/main/services/scanner/diagnosis'
import type { DirReadResult } from '../src/main/services/scanner/fsx'
import {
  probeSharePath,
  readShareCandidate,
} from '../src/main/services/scanner/shareProbe'
import {
  createAoiResolver,
  createElResolver,
  createLxtResolver,
  createPlResolver,
  probeLxtShare,
  probePlShare,
} from '../src/main/services/scanner/resolver'
import { createBreaker } from '../src/main/services/scanner/breaker'
import {
  createLogger,
  formatLogLine,
  isLogDayExpired,
  logFileName,
  parseLogDay,
  pruneOldLogs,
  retentionCutoffDay,
  serializeLogValue,
} from '../src/main/services/log'
import {
  createCategoryEntryActions,
  defaultSettings,
  isAppSettings,
  loadFrom,
  normalizeAoi,
  normalizeEl,
  normalizeLxt,
  normalizePl,
  normalizePreferences,
  normalizeSettings,
  normalizeTypeCatalog,
  normalizeTypeGroups,
} from '../src/main/services/settings'
import { createSettingsStore } from '../src/main/services/settings/store'
import {
  createRendererSettingsStore,
  selectCategoryError,
} from '../src/renderer/features/settings/settingsStore'
import {
  evaluateCategoryNetwork,
  extractUncHost,
  parseNetshWifiSsid,
  resolveMockNetworkEnv,
} from '../src/main/utils/networkEnv'
import {
  createHistoryStore,
  toTask,
} from '../src/main/services/scanner/history'
import { prepareScanTask } from '../src/main/services/scanner/workspace'
import { elPickableMachines } from '../src/renderer/features/scan/components/plant-machine-model'
import { ENTRY_DESCRIPTORS } from '../src/main/services/discovery/categories'
import { decideSignatureChange } from '../src/renderer/features/scan/sessionTransitions'
import {
  SCAN_CATEGORIES,
  SCAN_CATEGORY_META,
  normalizeScanCategory,
} from '../src/shared/scanCategories'
import {
  copyTaskMatchesCategory,
  deriveCopyReadModel,
  previewSizeLabel,
} from '../src/renderer/features/copy/copyReadModel'
import {
  buildPreview,
  buildProcessStatBlocks,
  filterRows,
  generateSheetData,
  layoutBlocksToMatrix,
  parseSheet,
} from '../src/renderer/features/excel/pipeline'
import type {
  ExcelFile,
  ExcelSheet,
} from '../src/renderer/features/excel/types'
import { createTaskTable } from '../src/main/utils/taskTable'
import { createTaskLifecycle } from '../src/main/utils/taskLifecycle'
import { createTaskArchive } from '../src/main/services/scanner/archive'
import { createScanLedger } from '../src/main/services/scanner/ledger'
import { createScanScope } from '../src/renderer/features/scan/scanScope'
import {
  deriveScanTaskView,
  elapsedLabel,
} from '../src/renderer/features/scan/scanReadModel'
import { formatEta } from '../src/renderer/utils/common'
import type { CopyTask } from '../src/shared/ipc'
import type { ScanTask } from '../src/shared/ipc'
import type { LxtShare, ShareState } from '../src/shared/ipc'
import { canCopyScanStatus } from '../src/shared/ipc'
import { summarizeIpcArgs } from '../src/main/ipc/log-summary'
import {
  describeUpdateError,
  isTransientCheckError,
} from '../src/main/services/update/errors'
import { detectInstallModeFromDir } from '../src/main/services/update/installMode'
import {
  describeTaskBlock,
  initialState,
  reduceUpdateState,
} from '../src/main/services/update/state'
import type { MachineResolver } from '../src/main/services/scanner/resolver'
import {
  CopyTaskRunner,
  SpeedMeter,
  buildCopyPlan,
  filterByMachines,
  isActiveCopyFor,
  planPreview,
} from '../src/main/services/copy/copy'
import { measureImageSizes } from '../src/main/services/copy/measure'
import {
  copyStoreOf,
  createCopyStore,
} from '../src/renderer/features/copy/copyStore'
import { scanStoreOf } from '../src/renderer/features/scan/stores/scanStore'
import {
  AOI_IMAGE_DIRS,
  DEFAULT_AOI_IMAGE_KIND,
  IPC_EVENTS,
  IPC_INVOKE,
  IPC_SEND,
  aoiSideOfName,
  elPlantOf,
} from '../src/shared/ipc'
import type { ScanCategory, ScanTaskParams } from '../src/shared/ipc'

// 路径由 join 拼出来：Windows 是 `\`，macOS/Linux 是 `/`。
// 断言与假 reader 比较前统一成 `/`，两种平台跑同一套用例。
const asPosix = (value: string) => value.replaceAll('\\', '/')

const results: { name: string; ok: boolean; detail?: string }[] = []

const test = async (name: string, fn: () => Promise<void>) => {
  try {
    await fn()
    results.push({ name, ok: true })
    console.log(`  ✓ ${name}`)
  } catch (error) {
    results.push({ name, ok: false, detail: (error as Error).message })
    console.error(`  ✗ ${name}\n    ${(error as Error).message}`)
  }
}

/* ---------------------------------------------------------------- 1. fsx */

const fsxTests = async () => {
  const root = await mkdtemp(join(tmpdir(), 'qf-fsx-'))

  await test('fsx: 不存在的目录 → missing', async () => {
    const r = await readDirSafe(join(root, 'nope'))
    assert.equal(r.status, 'missing')
    assert.equal(r.raw?.code, 'ENOENT')
    assert.ok((r.raw?.stack ?? '').length > 0, '应保留原始堆栈')
  })

  await test('fsx: 把文件当目录读 → missing（ENOTDIR 属路径错误）', async () => {
    const file = join(root, 'a.txt')
    await writeFile(file, 'x')
    const r = await readDirSafe(join(file, 'sub'))
    assert.equal(r.status, 'missing')
  })

  await test('fsx: 权限不足 → denied（Windows/root 下权限位失效，跳过）', async () => {
    // Windows 的 chmod 不改变 ACL，root 不受权限位限制；这组在对应平台跳过
    if (process.platform === 'win32' || process.getuid?.() === 0) {
      console.log('    · 当前平台不执行权限位测试，跳过')
      return
    }

    const locked = join(root, 'locked')
    await mkdir(locked, { recursive: true })
    const { chmod } = await import('node:fs/promises')
    await chmod(locked, 0o000)
    const r = await readDirSafe(join(locked, 'sub'))
    await chmod(locked, 0o755)
    assert.equal(r.status, 'denied')
  })
}

/* ------------------------------------------------- 2. 力禧特两步探测 */

const lxtTests = async () => {
  const base = await mkdtemp(join(tmpdir(), 'qf-lxt-'))
  const host = join(base, 'host')
  const share = join(host, 'el')
  const fixed = join(share, 'A-01-B')

  await mkdirP(join(fixed, '20261103'), { recursive: true })

  const hosts = new Map([['东区/1A', host]])
  const shares = new Map<string, string | null>([['东区/1A', null]])
  const persisted: (string | null)[] = []

  const resolver = createLxtResolver({
    hosts,
    shares,
    date: '20261103',
    onShare: (_m, s) => persisted.push(s),
  })

  await test('力禧特: 共享根可读时能探到 el', async () => {
    const r = await resolver.resolve('东区/1A')
    assert.equal(r.ok, true, r.reason)
    assert.ok(r.base.endsWith(join('el', 'A-01-B')), r.base)
  })

  await test('力禧特: 探测成功后回写 share', async () => {
    assert.deepEqual(persisted, ['el'])
  })

  await test('力禧特: 没有 A-01-B 时落盘空串（探过、没有）', async () => {
    const base2 = await mkdtemp(join(tmpdir(), 'qf-lxt2-'))
    const host2 = join(base2, 'host2')
    await mkdirP(join(host2, 'el'), { recursive: true })
    await mkdirP(join(host2, 'SaveImages'), { recursive: true })

    const writes: (string | null)[] = []
    const r2 = createLxtResolver({
      hosts: new Map([['东区/1B', host2]]),
      shares: new Map<string, string | null>([['东区/1B', null]]),
      date: '20261103',
      onShare: (_m, s) => writes.push(s),
    })

    const res = await r2.resolve('东区/1B')
    assert.equal(res.ok, false)
    assert.equal(res.unreachable, 'share')
    assert.match(res.reason, /都没有 A-01-B/)
    assert.deepEqual(writes, [''])
  })

  await test('力禧特: share 为空串时直接给结论，不再重探', async () => {
    const start = Date.now()
    const r3 = createLxtResolver({
      hosts: new Map([['东区/1C', host]]),
      shares: new Map<string, string | null>([['东区/1C', '']]),
      date: '20261103',
      onShare: () => undefined,
    })

    const res = await r3.resolve('东区/1C')
    assert.equal(res.ok, false)
    assert.equal(res.unreachable, 'share')
    // 没有网络往返，应当毫秒级返回
    assert.ok(Date.now() - start < 200, `耗时 ${Date.now() - start}ms`)
  })

  await test('力禧特: 共享根不存在但主机可读 → 判 share，不误报"目录不存在"', async () => {
    const res = await createLxtResolver({
      hosts: new Map([['东区/1D', base]]),
      shares: new Map<string, string | null>([['东区/1D', null]]),
      date: '20261103',
      onShare: () => undefined,
    }).resolve('东区/1D')

    assert.equal(res.ok, false)
    assert.equal(res.unreachable, 'share')
    // 关键：不能说"这台机器上没有 A-01-B"以外的话术去掩盖根缺失
    assert.match(res.reason, /A-01-B/)
  })

  await test('力禧特: 主机不存在 → 走 auth/share 分类而不是 network 误报', async () => {
    const res = await createLxtResolver({
      hosts: new Map([['东区/2A', join(base, 'ghost')]]),
      shares: new Map<string, string | null>([['东区/2A', null]]),
      date: '20261103',
      onShare: () => undefined,
    }).resolve('东区/2A')

    assert.equal(res.ok, false)
    // Linux 上不存在的主机路径是 ENOENT → 共享根 missing → 最终仍是 share
    assert.ok(['share', 'network', 'auth'].includes(res.unreachable ?? ''))
  })
}

/* ------------------------------------------------------ 3. 复制规划 */

const copyTests = async () => {
  const src = await mkdtemp(join(tmpdir(), 'qf-src-'))

  // 模拟 A02-A 下 9 张同名 img.jpg
  const images = []
  for (let i = 0; i < 9; i += 1) {
    const file = join(src, `m${i}.jpg`)
    await writeFile(file, `data-${i}`)
    images.push({
      path: `A02-A/EL/20261103/白班/8/NG_脏污_B/img.jpg`,
      absolutePath: file,
      name: 'img.jpg',
      machine: 'A02-A',
    })
  }

  await test('复制: skip 策略只跳目标已有同名的那一张，不牵连同批其他图', async () => {
    // 现场场景：目标目录里已经有 img.jpg，源里除了 img.jpg 还有别的图
    const dst = await mkdtemp(join(tmpdir(), 'qf-dst-a-'))
    await writeFile(join(dst, 'img.jpg'), 'preexisting')

    const mixed = [
      ...images.slice(0, 1),
      {
        path: 'A02-A/EL/20261103/白班/8/NG_脏污_B/other.png',
        absolutePath: images[1].absolutePath,
        name: 'other.png',
        machine: 'A02-A',
      },
    ]

    const task = new CopyTaskRunner({
      scanTaskId: 's1',
      targetDir: dst,
      params: { machines: ['A02-A'], layout: 'flat', conflict: 'skip' },
      images: mixed,
      emit: () => undefined,
    })
    task.start()
    await task.waitSettled()

    const snap = task.snapshot()
    assert.equal(snap.status, 'completed', snap.error ?? '')
    // img.jpg 目标已有 → 跳过；other.png 照常复制。以前是整组跳过，other.png 也会丢
    assert.equal(snap.progress.alreadyExists, 1, '目标已有同名应计 1 张')
    assert.equal(snap.progress.copied, 1, '同批其他图必须照常复制')
    assert.equal(snap.progress.failed, 0, '跳过不该报错')
    assert.equal(snap.progress.total, 2, 'total 要包含目标已存在的 1 张')
    assert.equal(snap.progress.copyTotal, 1, 'copyTotal 只算真正写盘的')
    assert.equal(
      snap.progress.copied +
        snap.progress.alreadyExists +
        snap.progress.skipped,
      2,
    )

    const files = await readdir(dst)
    assert.ok(files.includes('other.png'), `实际 ${files}`)
  })

  await test('复制: 9 张同名且目标已有该名 → 全部跳过，不产生 img1..img8', async () => {
    // 这是必须保留的行为：目标已有 img.jpg 时，本批同名图若强行编号落盘，
    // 第二次跑同一批会生成 img1...img8 的副本，等于重复复制。
    const dst = await mkdtemp(join(tmpdir(), 'qf-dst-b-'))
    await writeFile(join(dst, 'img.jpg'), 'preexisting')

    const task = new CopyTaskRunner({
      scanTaskId: 's1b',
      targetDir: dst,
      params: { machines: ['A02-A'], layout: 'flat', conflict: 'skip' },
      images,
      emit: () => undefined,
    })
    task.start()
    await task.waitSettled()

    const snap = task.snapshot()
    assert.equal(snap.status, 'completed', snap.error ?? '')
    assert.equal(snap.progress.copied, 0)
    assert.equal(snap.progress.alreadyExists, 9)
    assert.equal(snap.progress.failed, 0, '跳过不等于失败')
    // 以前 total 只取 plan.length，全部跳过时会显示「已完成 9 / 0 张」
    assert.equal(snap.progress.total, 9)
    assert.equal(snap.progress.copyTotal, 0)

    const files = await readdir(dst)
    assert.deepEqual(files.sort(), ['img.jpg', 'source.txt'].sort())
  })

  await test('复制: rename 策略下 9 张全落盘且互不覆盖', async () => {
    const dst2 = await mkdtemp(join(tmpdir(), 'qf-dst2-'))
    await writeFile(join(dst2, 'img.jpg'), 'x')

    const task = new CopyTaskRunner({
      scanTaskId: 's2',
      targetDir: dst2,
      params: { machines: ['A02-A'], layout: 'flat', conflict: 'rename' },
      images,
      emit: () => undefined,
    })
    task.start()
    await task.waitSettled()

    const snap = task.snapshot()
    assert.equal(snap.progress.copied, 9)
    assert.equal(snap.progress.renamed, 9)
    // 每张源文件 6 字节（data-N），9 张共 54 字节
    assert.equal(snap.progress.sizeUnknown, 0)
    assert.equal(snap.progress.totalBytes, 54)
    assert.equal(snap.progress.copiedBytes, 54)
    const files = await readdir(dst2)
    assert.equal(files.filter((n) => n.endsWith('.jpg')).length, 10)
  })

  await test('复制: retry() 不再崩 action 未定义，且不重跑整批规划', async () => {
    const dst3 = await mkdtemp(join(tmpdir(), 'qf-dst3-'))
    // 9 张里只有后 2 张的源文件不存在 → 恰好 2 张失败
    const brokenImages = images.map((img, i) =>
      i >= 7 ? { ...img, absolutePath: img.absolutePath + '.missing' } : img,
    )

    const task = new CopyTaskRunner({
      scanTaskId: 's3',
      targetDir: dst3,
      params: { machines: ['A02-A'], layout: 'flat', conflict: 'rename' },
      images: brokenImages,
      emit: () => undefined,
    })
    task.start()
    await task.waitSettled()

    const failed = task.snapshot()
    assert.equal(
      failed.progress.failed,
      2,
      `实际失败 ${failed.progress.failed}（${failed.status} / ${failed.error ?? '无错误'}）`,
    )
    assert.equal(failed.progress.copied, 7)

    // 重试：以前这里会抛 Cannot read properties of undefined (reading 'action')
    const retried = task.retry()
    assert.equal(retried.status, 'running')
    assert.equal(retried.progress.total, 2, '只重试失败的那 2 张，不是全量重跑')
    await task.waitSettled()

    const after = task.snapshot()
    // 源还是不存在，所以仍然失败 2 张；关键是过程不能崩、不能变成全量
    assert.equal(after.progress.failed, 2, `实际 ${after.progress.failed}`)
    assert.equal(after.progress.total, 2)
    assert.equal(after.status, 'completed')
    assert.equal(after.error, null)
  })

  await test('复制: 有失败项时清单仍写全量', async () => {
    const dst5 = await mkdtemp(join(tmpdir(), 'qf-dst6-'))
    const broken = images.map((img, i) =>
      i === 0 ? { ...img, absolutePath: img.absolutePath + '.miss' } : img,
    )
    const task = new CopyTaskRunner({
      scanTaskId: 's5',
      targetDir: dst5,
      params: { machines: ['A02-A'], layout: 'flat', conflict: 'rename' },
      images: broken,
      emit: () => undefined,
    })
    task.start()
    await task.waitSettled()

    const content = await (
      await import('node:fs/promises')
    ).readFile(join(dst5, 'source.txt'), 'utf-8')
    assert.equal(content.split('\n').filter(Boolean).length, 9)
  })

  await test('复制: retry() 在尾随反斜杠路径下也不崩', async () => {
    const dst4 = await mkdtemp(join(tmpdir(), 'qf-dst4-'))

    const task = new CopyTaskRunner({
      scanTaskId: 's4',
      targetDir: dst4,
      params: { machines: ['A'], layout: 'flat', conflict: 'skip' },
      images: [
        {
          path: 'A/EL/x/img.jpg',
          absolutePath: join(src, 'm0.jpg') + '\\',
          name: 'img.jpg',
          machine: 'A',
        },
      ],
      emit: () => undefined,
    })
    task.start()
    await task.waitSettled()
    // 带尾随反斜杠的源路径本身就是非法路径，会失败，但重试不能崩
    task.retry()
    await task.waitSettled()
    assert.ok(true)
  })

  await test('复制: retry() 按原分组目录落盘，不把绝对路径拼进目标目录', async () => {
    const dst = await mkdtemp(join(tmpdir(), 'qf-dst-folder-'))
    const missing = join(src, 'retry-missing.jpg')

    const task = new CopyTaskRunner({
      scanTaskId: 's6',
      targetDir: dst,
      params: {
        machines: ['A02-A'],
        layout: 'machine-type',
        conflict: 'rename',
      },
      images: [
        {
          path: 'A02-A/EL/20261103/白班/8/NG_脏污_B/x.jpg',
          absolutePath: missing,
          name: 'x.jpg',
          machine: 'A02-A',
        },
      ],
      emit: () => undefined,
    })
    task.start()
    await task.waitSettled()
    assert.equal(task.snapshot().progress.failed, 1, '源文件不存在应先失败')

    // 补上源文件后重试：分组目录应来自失败记录，而不是从绝对路径反推
    await writeFile(missing, 'retry-data')
    task.retry()
    await task.waitSettled()

    const after = task.snapshot()
    assert.equal(after.status, 'completed', after.error ?? '')
    assert.equal(after.progress.copied, 1, after.error ?? '')

    const target = join(dst, 'A02-A', 'NG_脏污_B', 'x.jpg')
    assert.equal(await readFile(target, 'utf-8'), 'retry-data')

    // 目标根下只应出现分组目录和清单，不能出现 tmp/、C: 这类嵌套段
    const top = await readdir(dst)
    assert.deepEqual(top.sort(), ['A02-A', 'source.txt'].sort())
  })

  await test('复制: 非图片文件不参与复制计划与总数', async () => {
    const dst = await mkdtemp(join(tmpdir(), 'qf-dst-nonimage-'))
    const txt = join(src, 'readme.txt')
    await writeFile(txt, 'not an image')

    const task = new CopyTaskRunner({
      scanTaskId: 's7',
      targetDir: dst,
      params: { machines: ['A02-A'], layout: 'flat', conflict: 'rename' },
      images: [
        images[0],
        {
          path: 'A02-A/EL/20261103/白班/8/NG_脏污_B/readme.txt',
          absolutePath: txt,
          name: 'readme.txt',
          machine: 'A02-A',
        },
      ],
      emit: () => undefined,
    })
    task.start()
    await task.waitSettled()

    const snap = task.snapshot()
    assert.equal(snap.progress.total, 1)
    assert.equal(snap.progress.copied, 1)
    const files = await readdir(dst)
    assert.ok(!files.includes('readme.txt'), `实际 ${files}`)
  })

  await test('复制: .bmp 文件按图片参与计划（森标 AOI 原生格式）', async () => {
    const dst = await mkdtemp(join(tmpdir(), 'qf-dst-bmp-'))
    const bmp = join(src, 'aoi.bmp')
    await writeFile(bmp, 'bmp-data')

    const task = new CopyTaskRunner({
      scanTaskId: 's8',
      targetDir: dst,
      params: { machines: ['东区/1A'], layout: 'flat', conflict: 'rename' },
      images: [
        {
          path: '东区/1A/20261103/20.5/色斑B-/aoi.bmp',
          absolutePath: bmp,
          name: 'aoi.bmp',
          machine: '东区/1A',
        },
      ],
      emit: () => undefined,
    })
    task.start()
    await task.waitSettled()

    const snap = task.snapshot()
    assert.equal(snap.progress.total, 1)
    assert.equal(snap.progress.copied, 1)
    assert.equal(snap.progress.totalBytes, 8)
    const files = await readdir(dst)
    assert.ok(files.includes('aoi.bmp'), `实际 ${files}`)
  })

  await test('复制计划: 预览与执行共用同一份判定', async () => {
    const dst = await mkdtemp(join(tmpdir(), 'qf-plan-'))
    // 目标里已有一张 img.jpg，源里有 9 张同名
    await writeFile(join(dst, 'img.jpg'), 'preexisting')

    const params = {
      machines: ['A02-A'],
      layout: 'flat' as const,
      conflict: 'skip' as const,
    }
    const plan = await buildCopyPlan({ images, params, targetDir: dst })

    assert.equal(plan.picked.length, 9)
    // 预览口径：同名坑位只算一次
    assert.equal(plan.conflicts, 1)
    assert.equal(plan.alreadyExists, 9)
    assert.equal(plan.copyTotal, 0)
    assert.equal(plan.items.length, 0)

    const task = new CopyTaskRunner({
      scanTaskId: 's-plan',
      targetDir: dst,
      params,
      images,
      emit: () => undefined,
    })
    task.start()
    await task.waitSettled()

    const snap = task.snapshot()
    assert.equal(snap.progress.total, plan.picked.length)
    assert.equal(snap.progress.alreadyExists, plan.alreadyExists)
    assert.equal(snap.progress.copyTotal, plan.copyTotal)
  })

  await test('复制计划: 没选目录时只统计张数与分组', async () => {
    const plan = await buildCopyPlan({
      images,
      params: {
        machines: ['A02-A'],
        layout: 'machine',
        conflict: 'rename',
      },
    })

    assert.equal(plan.picked.length, 9)
    assert.equal(plan.conflicts, 0)
    assert.equal(plan.items.length, 0)
    assert.deepEqual(plan.folders, ['A02-A'])
    assert.deepEqual(plan.perMachine, [{ machine: 'A02-A', images: 9 }])
  })

  await test('复制: 空机台列表表示一台都不选，不再等于全选', async () => {
    assert.equal(filterByMachines(images, []).length, 0)
    assert.equal(filterByMachines(images, ['A02-A']).length, images.length)
    assert.equal(filterByMachines(images, ['B01-A']).length, 0)
  })

  await test('复制会话: 跟随扫描任务自动重置、保留目标目录，表头全选恢复渐进自动补选', async () => {
    const store = createCopyStore('el')
    store.getState().setTarget('/saved-target', 'saved-target')

    // 任务 t1 初始命中两台机台 -> 默认全选
    store.getState().syncScanTask({
      id: 't1',
      branches: [
        { machine: 'A02-A', status: 'hit', matchedDirs: 1, images: 3 },
        { machine: 'A02-B', status: 'hit', matchedDirs: 1, images: 2 },
        { machine: 'A02-C', status: 'empty', matchedDirs: 0, images: 0 },
      ],
    })
    assert.deepEqual(store.getState().machines, ['A02-A', 'A02-B'])

    // 用户取消全选 -> 同一任务后续新命中机台不得强行补回
    store.getState().toggleAll(['A02-A', 'A02-B'], false)
    store.getState().syncScanTask({
      id: 't1',
      branches: [
        { machine: 'A02-A', status: 'hit', matchedDirs: 1, images: 3 },
        { machine: 'A02-B', status: 'hit', matchedDirs: 1, images: 2 },
        { machine: 'A02-D', status: 'hit', matchedDirs: 1, images: 4 },
      ],
    })
    assert.deepEqual(
      store.getState().machines,
      [],
      '用户取消全选后，同一任务的渐进更新不能把机台补回来',
    )

    // 扫描途中用户再次勾选表头全选 -> selectionTouched 归零，后续新命中机台继续自动补选
    store.getState().toggleAll(['A02-A', 'A02-B', 'A02-D'], true)
    store.getState().syncScanTask({
      id: 't1',
      branches: [
        { machine: 'A02-A', status: 'hit', matchedDirs: 1, images: 3 },
        { machine: 'A02-B', status: 'hit', matchedDirs: 1, images: 2 },
        { machine: 'A02-D', status: 'hit', matchedDirs: 1, images: 4 },
        { machine: 'A02-E', status: 'hit', matchedDirs: 1, images: 1 },
      ],
    })
    assert.deepEqual(
      store.getState().machines,
      ['A02-A', 'A02-B', 'A02-D', 'A02-E'],
      '重新勾选表头全选后，渐进扫描后续命中的机台应自动补选',
    )

    // 绑定 scanStoreOf('el')：切换或清除扫描结果时自动重置复制状态并保留目标目录
    const boundCopy = copyStoreOf('el')
    const boundScan = scanStoreOf('el')
    boundCopy.getState().setTarget('/keep-dir', 'keep-dir')
    boundCopy.getState().setError('上一轮复制失败')

    boundScan.getState().setTask({
      id: 'scan-live-1',
      status: 'completed',
      params: {
        category: 'el',
        machines: ['B01-A'],
        date: '20261104',
        shift: '白班',
        slots: ['8'],
        types: ['NG'],
      },
      progress: {} as never,
      branches: [
        { machine: 'B01-A', status: 'hit', matchedDirs: 1, images: 5 },
      ],
      pauseReason: null,
      error: null,
      createdAt: 1,
      startedAt: 1,
      finishedAt: 2,
      totalImages: 5,
      preview: [],
      elapsedMs: 1,
    })
    assert.deepEqual(boundCopy.getState().machines, ['B01-A'])
    assert.equal(boundCopy.getState().error, null)
    assert.equal(boundCopy.getState().targetDir, '/keep-dir')

    boundCopy.getState().setError('本轮复制异常')
    boundScan.getState().setTask(null)
    assert.deepEqual(boundCopy.getState().machines, [])
    assert.equal(boundCopy.getState().error, null)
    assert.equal(boundCopy.getState().targetDir, '/keep-dir')
    boundCopy.getState().clearTarget()
  })

  await test('复制: 实时网速按最近 5 秒滑动窗口', async () => {
    const meter = new SpeedMeter(5000, 250)

    meter.reset(0, 0)
    assert.equal(meter.value(0, 0), 0)
    assert.equal(meter.value(1000, 1_000_000), 1_000_000)
    assert.equal(meter.value(2000, 2_000_000), 1_000_000)
    // 窗口内没有新字节：旧样本被裁掉，速度归零而不是一直显示旧值
    assert.equal(meter.value(9000, 2_000_000), 0)
  })

  await test('厂区: EL 机台名首字母决定东西区', async () => {
    assert.equal(elPlantOf('A02-A'), 'east')
    assert.equal(elPlantOf('a-LXJC-01'), 'east')
    assert.equal(elPlantOf('B-LXJC-01'), 'west')
    assert.equal(elPlantOf('C01-A'), null)
    assert.equal(elPlantOf(''), null)
  })

  await test('复制预览: 体积只统计勾选的图片', async () => {
    const preview = await planPreview(
      [
        ...images.slice(0, 2),
        {
          // 说明文件不是图片，不该算进「将复制 N 张」与体积
          path: 'A02-A/EL/20261103/白班/8/NG_脏污_B/note.txt',
          absolutePath: join(src, 'note.txt'),
          name: 'note.txt',
          machine: 'A02-A',
        },
      ],
      { machines: ['A02-A'], layout: 'flat', conflict: 'rename' },
    )

    assert.equal(preview.total, 2)
    // m0/m1 各写入了 data-0 / data-1，共 12 字节
    assert.equal(preview.totalBytes, 12)
    assert.equal(preview.sizeUnknown, 0)
  })

  await test('复制预览: stat 失败计入 sizeUnknown，已知体积照常累加', async () => {
    const preview = await planPreview(
      [
        ...images.slice(0, 2),
        {
          path: 'A02-A/EL/20261103/白班/8/NG_脏污_B/missing.jpg',
          absolutePath: join(src, 'does-not-exist.jpg'),
          name: 'missing.jpg',
          machine: 'A02-A',
        },
      ],
      { machines: ['A02-A'], layout: 'flat', conflict: 'rename' },
    )

    assert.equal(preview.total, 3)
    assert.equal(preview.totalBytes, 12)
    assert.equal(preview.sizeUnknown, 1)
  })

  await test('复制预览: 超过 5000 张未知项跳过 stat，但自带 ScannedImage.size 的超大图集零 IO 精确汇总', async () => {
    const unknownMany = Array.from({ length: 5001 }, (_, i) => ({
      path: `A02-A/EL/20261103/白班/8/NG_脏污_B/${i}.jpg`,
      absolutePath: join(src, `${i}.jpg`),
      name: `${i}.jpg`,
      machine: 'A02-A',
    }))

    const unknownPreview = await planPreview(unknownMany, {
      machines: ['A02-A'],
      layout: 'flat',
      conflict: 'rename',
    })

    assert.equal(unknownPreview.total, 5001)
    assert.equal(unknownPreview.totalBytes, 0)
    assert.equal(unknownPreview.sizeUnknown, 5001)

    let statCalls = 0
    const knownMany = Array.from({ length: 5005 }, (_, i) => ({
      path: `A02-A/EL/20261103/白班/8/NG_脏污_B/known-${i}.jpg`,
      absolutePath: join(src, `known-${i}.jpg`),
      name: `known-${i}.jpg`,
      machine: 'A02-A',
      size: 100,
    }))

    const knownTotals = await measureImageSizes(knownMany, {
      statFile: async () => {
        statCalls += 1
        return { size: 999 }
      },
    })

    assert.equal(statCalls, 0, '自带 image.size 时不得发起任何 stat IO')
    assert.equal(knownTotals.totalBytes, 500_500)
    assert.equal(knownTotals.sizeUnknown, 0)

    const mixedTotals = await measureImageSizes(
      [...knownMany.slice(0, 2), ...unknownMany],
      {
        statFile: async () => {
          statCalls += 1
          return { size: 999 }
        },
      },
    )
    assert.equal(statCalls, 0)
    assert.equal(mixedTotals.totalBytes, 200, '未知项超限时仍保留已知项字节和')
    assert.equal(mixedTotals.sizeUnknown, 5001)
  })

  await test('体积解析与受限探测: CopyTaskRunner 直通 ScannedImage.size、旧记录缓存复用与共享根熔断', async () => {
    const file = join(src, 'cache-me.jpg')
    await writeFile(file, 'abcd')
    const legacyImage = {
      path: 'A02-A/EL/20261103/白班/8/NG_脏污_B/cache-me.jpg',
      absolutePath: file,
      name: 'cache-me.jpg',
      machine: 'A02-A',
    }

    const first = await measureImageSizes([legacyImage])
    assert.equal(first.totalBytes, 4)

    // 同名文件被改写后，旧记录内部缓存仍给第一次结论；随后启动的 CopyTaskRunner 也零 stat 复用
    await writeFile(file, 'abcdefgh')
    const second = await measureImageSizes([legacyImage])
    assert.equal(second.totalBytes, 4)

    let runnerStatCalls = 0
    const dst = await mkdtemp(join(tmpdir(), 'qf-dst-known-size-'))
    const sizedFile = join(src, 'already-sized.jpg')
    await writeFile(sizedFile, 'hello!')

    const runner = new CopyTaskRunner({
      scanTaskId: 's-sized',
      targetDir: dst,
      params: { machines: ['A02-A'], layout: 'flat', conflict: 'rename' },
      images: [
        legacyImage,
        {
          path: 'A02-A/EL/20261103/白班/8/NG_脏污_B/already-sized.jpg',
          absolutePath: sizedFile,
          name: 'already-sized.jpg',
          machine: 'A02-A',
          size: 6,
        },
      ],
      emit: () => undefined,
      statFile: async () => {
        runnerStatCalls += 1
        return { size: 999 }
      },
    })
    runner.start()
    await runner.waitSettled()

    const snap = runner.snapshot()
    assert.equal(runnerStatCalls, 0, '历史 size 直通与预检查缓存均不触发 stat')
    assert.equal(snap.progress.totalBytes, 10)
    assert.equal(snap.progress.copiedBytes, 10)

    // 共享根熔断：网络错误首张即熔断同根，非网络连续失败 3 张熔断该根，不影响健康根
    const probedPaths: string[] = []
    const circuit = await measureImageSizes(
      [
        {
          path: '1.jpg',
          absolutePath: '\\\\10.0.0.99\\el\\1.jpg',
          name: '1.jpg',
        },
        {
          path: '2.jpg',
          absolutePath: '\\\\10.0.0.99\\el\\2.jpg',
          name: '2.jpg',
        },
        ...[1, 2, 3, 4, 5].map((n) => ({
          path: `bad-${n}.jpg`,
          absolutePath: `\\\\10.0.0.88\\el\\bad-${n}.jpg`,
          name: `bad-${n}.jpg`,
        })),
        {
          path: 'ok.jpg',
          absolutePath: '\\\\10.0.0.77\\el\\ok.jpg',
          name: 'ok.jpg',
        },
      ],
      {
        concurrency: 1,
        cache: new Map(),
        statFile: async (targetPath) => {
          probedPaths.push(targetPath)
          if (targetPath.includes('10.0.0.99')) return { networkError: true }
          if (targetPath.includes('10.0.0.88')) return {}
          return { size: 512 }
        },
      },
    )

    assert.equal(circuit.totalBytes, 512)
    assert.equal(circuit.sizeUnknown, 7)
    assert.equal(
      probedPaths.filter((p) => p.includes('10.0.0.99')).length,
      1,
      '网络错误必须首张立刻熔断该共享根',
    )
    assert.equal(
      probedPaths.filter((p) => p.includes('10.0.0.88')).length,
      3,
      '连续 3 次非网络失败后熔断该共享根，跳过第 4、5 张',
    )
  })

  await test('复制面板: 体积文案', async () => {
    assert.equal(previewSizeLabel(null, true), '计算中…')
    assert.equal(previewSizeLabel(null, false), null)
    assert.equal(
      previewSizeLabel(
        {
          machines: ['A'],
          total: 2,
          perMachine: [],
          folders: [],
          conflicts: 0,
          totalBytes: 0,
          sizeUnknown: 2,
        },
        false,
      ),
      '大小未知',
    )
    assert.equal(
      previewSizeLabel(
        {
          machines: ['A'],
          total: 2,
          perMachine: [],
          folders: [],
          conflicts: 0,
          totalBytes: 2048,
          sizeUnknown: 0,
        },
        false,
      ),
      '2 KB',
    )
  })

  await test('复制: 快照带类别，缺省回落 el', async () => {
    const base = {
      scanTaskId: 'scan-category',
      targetDir: join(tmpdir(), 'qf-copy-category'),
      params: {
        machines: ['A'],
        layout: 'flat' as const,
        conflict: 'skip' as const,
      },
      images: [],
      emit: () => undefined,
    }

    assert.equal(new CopyTaskRunner(base).snapshot().category, 'el')
    assert.equal(
      new CopyTaskRunner({ ...base, category: 'lxt' }).snapshot().category,
      'lxt',
    )
  })

  await test('复制互斥: 只按同一扫描任务挡未结束的复制', async () => {
    for (const status of ['pending', 'running', 'paused'] as const) {
      assert.equal(
        isActiveCopyFor('scan-1', { scanTaskId: 'scan-1', status }),
        true,
        `${status} 应挡住同一扫描任务的再次复制`,
      )
    }
    for (const status of ['completed', 'canceled', 'failed'] as const) {
      assert.equal(
        isActiveCopyFor('scan-1', { scanTaskId: 'scan-1', status }),
        false,
        `${status} 允许重新复制`,
      )
    }
    assert.equal(
      isActiveCopyFor('scan-2', { scanTaskId: 'scan-1', status: 'running' }),
      false,
      '不同扫描任务可以并行复制',
    )
  })
}

/* ------------------------------------------------ 4. 扫描任务端到端 */

const scanTests = async () => {
  const { ScanTaskRunner } = await import('../src/main/services/scanner/task')

  const run = async (params: ScanTaskParams, resolver: MachineResolver) => {
    const runner = new ScanTaskRunner(
      params,
      {
        category: (params.category ?? 'el') as ScanCategory,
        resolver,
        load: { readConcurrency: 2, machineBatchSize: 2 },
      },
      () => undefined,
    )
    runner.start()
    await runner.waitSettled()
    return runner.snapshot()
  }

  await test('扫描: 类型目录存在但没图片 → 文案是「没有图片文件」而非「没有所选类型」', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sc-aoi-'))
    const shiftDir = join(root, '20261103', '20.5')
    // 色斑B- 存在但是空的
    await mkdirP(join(shiftDir, '色斑B-'), { recursive: true })
    // 色差B- 有图
    await mkdirP(join(shiftDir, '色差B-'), { recursive: true })
    await writeFile(join(shiftDir, '色差B-', 'a.jpg'), 'x')

    const resolver = {
      category: 'aoi',
      shape: {
        shiftDir: (sh: string) => (sh === '白班' ? '8.5' : '20.5'),
        hasSlots: false,
        baseBrokenAt: '共享名',
      },
      validate: () => null,
      resolve: async () => ({ ok: true, base: root, reason: '' }),
      segments: (m: string, dir: string) => [
        m,
        ...dir.slice(root.length).split('/').filter(Boolean),
      ],
    }

    const snap = await run(
      {
        category: 'aoi',
        machines: ['东区/5A背检'],
        date: '20261103',
        shift: '夜班',
        slots: [],
        types: ['色斑B-', '色差B-'],
      },
      resolver,
    )

    assert.equal(snap.status, 'completed', snap.error ?? '')
    const branch = snap.branches[0]
    assert.equal(branch.images, 1, '色差B- 里的图应被扫到')
    assert.equal(branch.status, 'hit')
  })

  await test('扫描: 所有类型都没图片时明确说「没有图片文件」', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sc-aoi2-'))
    const shiftDir = join(root, '20261103', '20.5')
    await mkdirP(join(shiftDir, '色斑B-'), { recursive: true })

    const resolver = {
      category: 'aoi',
      shape: {
        shiftDir: () => '20.5',
        hasSlots: false,
        baseBrokenAt: '共享名',
      },
      validate: () => null,
      resolve: async () => ({ ok: true, base: root, reason: '' }),
      segments: (m: string) => [m],
    }

    const snap = await run(
      {
        category: 'aoi',
        machines: ['东区/5A背检'],
        date: '20261103',
        shift: '夜班',
        slots: [],
        types: ['色斑B-'],
      },
      resolver,
    )

    const branch = snap.branches[0]
    assert.equal(branch.status, 'empty')
    assert.equal(branch.emptyReason, 'no-images')
    assert.equal(branch.brokenAt, undefined, '新结果不再写「未命中」哨兵')
    assert.match(branch.message ?? '', /没有图片文件/)
    // 文案必须给出可读信息：说清"检查了几个目录"并列出实际存在的类型，
    // 不能只丢一串全 0 的数字（现场第一版就是「已匹配 0 个目录，共 0 张」）
    assert.match(branch.message ?? '', /已检查 \d+ 个目录/)
    assert.match(branch.message ?? '', /实际存在：.*色斑B-/)
    assert.doesNotMatch(
      branch.message ?? '',
      /没有所选类型/,
      '类型明明存在，不能说没有所选类型',
    )
  })

  await test('扫描: 类型真的不存在时才说「没有所选类型」', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sc-aoi3-'))
    const shiftDir = join(root, '20261103', '20.5')
    await mkdirP(join(shiftDir, '色差B-'), { recursive: true })

    const resolver = {
      category: 'aoi',
      shape: {
        shiftDir: () => '20.5',
        hasSlots: false,
        baseBrokenAt: '共享名',
      },
      validate: () => null,
      resolve: async () => ({ ok: true, base: root, reason: '' }),
      segments: (m: string) => [m],
    }

    const snap = await run(
      {
        category: 'aoi',
        machines: ['东区/5A背检'],
        date: '20261103',
        shift: '夜班',
        slots: [],
        types: ['色斑B-'],
      },
      resolver,
    )

    const branch = snap.branches[0]
    assert.equal(branch.status, 'empty')
    assert.equal(branch.brokenAt, '类型')
    assert.match(branch.message ?? '', /没有所选类型/)
  })

  await test('扫描: 有时段路径所选类型全不存在时，不误报「没有图片文件」', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sc-slot-'))
    const typeDir = join(root, '20261103', '白班', '8', '色差B-')
    await mkdirP(typeDir, { recursive: true })
    await writeFile(join(typeDir, 'a.jpg'), 'x')

    const resolver = {
      category: 'el' as const,
      shape: {},
      validate: () => null,
      resolve: async () => ({ ok: true, base: root, reason: '' }),
      segments: (m: string, dir: string) => [
        m,
        ...dir.slice(root.length).split('/').filter(Boolean),
      ],
    }

    const snap = await run(
      {
        category: 'el',
        machines: ['A02-A'],
        date: '20261103',
        shift: '白班',
        slots: ['8'],
        types: ['色斑B-'],
      },
      resolver,
    )

    const branch = snap.branches[0]
    assert.equal(branch.status, 'empty')
    assert.equal(branch.brokenAt, '类型', `实际 ${branch.brokenAt}`)
    assert.match(branch.message ?? '', /没有所选类型/)
    assert.doesNotMatch(branch.message ?? '', /没有图片文件/)
    assert.ok(
      branch.availableTypes?.includes('色差B-'),
      '实际存在的类型要保留给界面提示',
    )
  })

  await test('扫描: 日期目录缺失时写入 missingName', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sc-missing-date-'))

    const resolver = {
      category: 'el' as const,
      shape: {},
      validate: () => null,
      resolve: async () => ({ ok: true, base: root, reason: '' }),
      segments: (m: string) => [m],
    }

    const snap = await run(
      {
        category: 'el',
        machines: ['A02-A'],
        date: '20261103',
        shift: '白班',
        slots: ['8'],
        types: ['色斑B-'],
      },
      resolver,
    )

    const branch = snap.branches[0]
    assert.equal(branch.status, 'missing')
    assert.equal(branch.brokenAt, '日期')
    assert.equal(branch.missingName, '20261103')
    assert.equal(branch.images, 0)
  })

  await test('状态文案: 短文案与图片列映射', async () => {
    const { branchSummary, emptyReasonOf } =
      await import('../src/renderer/features/scan/components/scanStatus')

    const make = (patch: Record<string, unknown>) =>
      ({
        machine: 'A02-A',
        status: 'missing',
        matchedDirs: 0,
        images: 0,
        ...patch,
      }) as Parameters<typeof branchSummary>[0]

    assert.deepEqual(
      branchSummary(
        make({ status: 'unreachable', unreachableReason: 'auth' }),
        undefined,
      ),
      { statusText: '未认证', imagesText: '—' },
    )

    assert.deepEqual(
      branchSummary(make({ brokenAt: '日期', missingName: '20261103' }), {
        date: '20261103',
      } as ScanTaskParams),
      { statusText: '20261103 目录不存在', imagesText: '0 张' },
    )

    assert.deepEqual(branchSummary(make({ brokenAt: 'EL' }), undefined), {
      statusText: 'EL 目录不存在',
      imagesText: '0 张',
    })

    // 旧历史没有 missingName：从 message 里提取
    assert.deepEqual(
      branchSummary(
        make({
          brokenAt: '日期',
          message:
            '「\\\\10.1.1.1\\DC\\A02-A\\EL」下没有「20261103」，实际存在：（空目录）',
        }),
        { date: '20261103' } as ScanTaskParams,
      ),
      { statusText: '20261103 目录不存在', imagesText: '0 张' },
    )

    assert.deepEqual(
      branchSummary(make({ status: 'empty', brokenAt: '未命中' }), undefined),
      { statusText: '目录内无图片', imagesText: '0 张' },
    )

    assert.deepEqual(
      branchSummary(make({ status: 'empty', brokenAt: '类型' }), undefined),
      { statusText: '没有所选类型', imagesText: '0 张' },
    )

    assert.deepEqual(
      branchSummary(
        make({ status: 'empty', emptyReason: 'no-images' }),
        undefined,
      ),
      { statusText: '目录内无图片', imagesText: '0 张' },
    )

    assert.deepEqual(
      branchSummary(
        make({ status: 'empty', emptyReason: 'types-missing' }),
        undefined,
      ),
      { statusText: '没有所选类型', imagesText: '0 张' },
    )

    assert.equal(emptyReasonOf({ emptyReason: 'no-images' }), 'no-images')
    assert.equal(
      emptyReasonOf({ emptyReason: 'types-missing' }),
      'types-missing',
    )
    assert.equal(emptyReasonOf({ brokenAt: '未命中' }), 'no-images')
    assert.equal(emptyReasonOf({ brokenAt: '类型' }), 'types-missing')
    assert.equal(emptyReasonOf({}), null)

    assert.deepEqual(
      branchSummary(
        make({ status: 'hit', matchedDirs: 3, images: 12 }),
        undefined,
      ),
      { statusText: '3 个目录', imagesText: '12 张' },
    )

    assert.deepEqual(branchSummary(make({ status: 'skipped' }), undefined), {
      statusText: '未探测',
      imagesText: '—',
    })

    // 机台不在入口目录里：保留可读原因，而不是硬套「目录不存在」
    assert.deepEqual(
      branchSummary(
        make({ brokenAt: '机台标识', message: '该机台已不在入口目录中' }),
        undefined,
      ),
      { statusText: '该机台已不在入口目录中', imagesText: '0 张' },
    )
  })

  await test('探测: 利珀不再枚举 \\\\IP 根，力禧特空结论落为字符串', async () => {
    const { probeLxtShare, probePlShare } =
      await import('../src/main/services/scanner/resolver')

    // 力禧特：共享根可读，但两边都没有 A-01-B → ''（探过、没有）
    const lxtHost = await mkdtemp(join(tmpdir(), 'sc-lxt-probe-'))
    await mkdirP(join(lxtHost, 'el'), { recursive: true })
    await mkdirP(join(lxtHost, 'SaveImages'), { recursive: true })
    assert.equal(await probeLxtShare(lxtHost, '20261103'), '')

    // 利珀：只有根枚举才可能命中的目录（6a-old），新实现不应再读 \\IP 根
    const plHost = await mkdtemp(join(tmpdir(), 'sc-pl-probe-'))
    await mkdirP(join(plHost, '6a-old', 'Matting', '2026.11.03'), {
      recursive: true,
    })
    assert.equal(await probePlShare(plHost, '6A', '东区', '20261103'), '')
  })
}

/* ---------------------------------------------------------------- 5. 图片扩展名 */

const imageTests = async () => {
  const { isImageFile, IMAGE_EXTENSIONS } =
    await import('../src/shared/imageExtensions')
  const { ScanTaskRunner } = await import('../src/main/services/scanner/task')

  await test('图片: .bmp 算图片（森标 AOI 原生格式）', async () => {
    assert.equal(isImageFile('A02_20261103.bmp'), true)
    assert.equal(isImageFile('A02.BMP'), true, '大写扩展名也要认')
    assert.equal(IMAGE_EXTENSIONS.has('.bmp'), true)
  })

  await test('图片: 支持清单覆盖 MDN 常见位图格式', async () => {
    const supported = [
      '.jpg',
      '.jpeg',
      '.jpe',
      '.jif',
      '.jfif',
      '.pjpeg',
      '.pjp',
      '.png',
      '.apng',
      '.webp',
      '.avif',
      '.gif',
      '.bmp',
      '.dib',
      '.tif',
      '.tiff',
    ]
    for (const ext of supported) {
      assert.equal(isImageFile(`a${ext}`), true, ext)
    }

    // 矢量图、图标/光标不是产线采集的位图，不能混进复制清单
    for (const ext of [
      '.svg',
      '.svgz',
      '.ico',
      '.cur',
      '.heic',
      '.heif',
      '.jxl',
      '.txt',
    ]) {
      assert.equal(isImageFile(`a${ext}`), false, ext)
    }
  })

  await test('图片: 原有格式与非常规名仍按原规则', async () => {
    for (const name of ['a.png', 'a.jpg', 'a.jpeg', 'a.webp', 'a.gif']) {
      assert.equal(isImageFile(name), true, name)
    }
    assert.equal(isImageFile('a.tar.gz'), false)
    assert.equal(isImageFile('readme'), false)
    assert.equal(isImageFile('.bmp'), false, '只有扩展名不算文件')
    assert.equal(isImageFile('a.txt'), false)
    assert.equal(isImageFile('a.bmp.tmp'), false)
  })

  await test('扫描: AOI 类型目录里只有 .bmp 时能出图（真机 0 张的根因）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sc-bmp-'))
    const shiftDir = join(root, '20261103', '20.5')
    await mkdirP(join(shiftDir, '色斑B-'), { recursive: true })
    await writeFile(join(shiftDir, '色斑B-', 'A02_1.bmp'), 'x')
    await writeFile(join(shiftDir, '色斑B-', 'A02_2.BMP'), 'x')
    // 同目录里的非图片文件不应被当成图
    await writeFile(join(shiftDir, '色斑B-', 'note.txt'), 'x')

    const resolver = {
      category: 'aoi',
      shape: {
        shiftDir: () => '20.5',
        hasSlots: false,
        baseBrokenAt: '共享名',
      },
      validate: () => null,
      resolve: async () => ({ ok: true, base: root, reason: '' }),
      segments: (m: string, dir: string) => [m, dir.slice(root.length)],
    }

    const runner = new ScanTaskRunner(
      {
        category: 'aoi',
        machines: ['东区/5A正检'],
        date: '20261103',
        shift: '夜班',
        slots: [],
        types: ['色斑B-'],
      },
      {
        category: 'aoi',
        resolver,
        load: { readConcurrency: 2, machineBatchSize: 2 },
      },
      () => undefined,
    )
    runner.start()
    await runner.waitSettled()
    const snap = runner.snapshot()

    const branch = snap.branches[0]
    assert.equal(
      branch.status,
      'hit',
      `实际 ${branch.status} / ${branch.message}`,
    )
    assert.equal(branch.images, 2, `应只认 2 张 bmp，实际 ${branch.images}`)
    const collected = runner.getImages()
    assert.equal(
      collected.length,
      2,
      `结果集应有 2 张，实际 ${collected.length}`,
    )
    assert.ok(
      collected.every((image) => /\.bmp$/i.test(image.name)),
      '结果集里不应混入 txt',
    )
  })
}

/* ---------------------------------------------------------------- 6. 断网熔断 */

/**
 * 熔断测试的地方要注意：旧实现是「连续 5 次不可达」，不分原因、
 * 一遇到非网络失败就清零；新实现是最近 12 次里 90% 以上不可达。
 * 这两类场景正是真机上"卡住"的来源，必须各写一条。
 */
const breakerTests = async () => {
  const { ScanTaskRunner } = await import('../src/main/services/scanner/task')

  /**
   * 按机台名给出剧本：每台机器第一次解析时返回指定结果。
   *
   * 用 Map 而不是"按调用顺序依次取"：并发下解析顺序不保证，
   * 顺序取会让测试结果随调度抖动（第一版就是这么写成 flaky 的）。
   */
  const makeResolver = (
    root: string,
    plan: ReadonlyMap<string, 'ok' | 'unreachable' | 'missing' | 'auth'>,
  ): MachineResolver => ({
    category: 'aoi',
    shape: { shiftDir: () => '20.5', hasSlots: false, baseBrokenAt: '共享名' },
    validate: () => null,
    resolve: async (machine: string) => {
      const state = plan.get(machine) ?? 'ok'

      if (state === 'auth') {
        return {
          ok: false,
          base: '',
          reason: '未认证',
          brokenAt: '共享名',
          unreachable: 'auth',
        }
      }

      return state === 'unreachable'
        ? {
            ok: false,
            base: '',
            reason: '不可达',
            brokenAt: '共享名',
            unreachable: 'network',
          }
        : {
            ok: true,
            base: join(root, machine.replace('/', '_')),
            reason: '',
          }
    },
    segments: (m: string) => [m],
  })

  const buildRoot = async (machines: string[]) => {
    const root = await mkdtemp(join(tmpdir(), 'sc-breaker-'))
    for (const machine of machines) {
      const shiftDir = join(root, machine.replace('/', '_'), '20261103', '20.5')
      await mkdirP(join(shiftDir, '色斑B-'), { recursive: true })
      await writeFile(join(shiftDir, '色斑B-', 'a.bmp'), 'x')
    }
    return root
  }

  await test('熔断: 阈值边界（窗口 / 比例 / 机台累计 / 复位）', async () => {
    const fresh = () => {
      const state = { pauses: 0, running: true }

      return {
        state,
        breaker: createBreaker({
          taskId: 't',
          isRunning: () => state.running,
          onPause: () => {
            state.pauses += 1
          },
        }),
      }
    }

    // 样本不足 8 个不下结论；第 8 个仍失败才暂停
    const first = fresh()
    for (let i = 0; i < 7; i += 1) first.breaker.sampleRead(true)
    assert.equal(first.state.pauses, 0)
    first.breaker.sampleRead(true)
    assert.equal(first.state.pauses, 1)

    // 暂停之后不再重复触发
    first.state.running = false
    first.breaker.sampleRead(true)
    assert.equal(first.state.pauses, 1)

    // 恰好 9/10 = 90% 触发；8/9 = 88.9% 不触发
    const ratio = fresh()
    for (let i = 0; i < 7; i += 1) ratio.breaker.sampleRead(true)
    ratio.breaker.sampleRead(false)
    ratio.breaker.sampleRead(true)
    assert.equal(ratio.state.pauses, 0, '8/9 不该暂停')
    ratio.breaker.sampleRead(true)
    assert.equal(ratio.state.pauses, 1, '9/10 应暂停')

    // 机台跨批累计：3 批全不通才暂停
    const batch = fresh()
    const oneBatch = (reachable: boolean) => {
      batch.breaker.beginBatch()
      batch.breaker.sampleMachine(reachable)
      batch.breaker.endBatch()
    }
    oneBatch(false)
    oneBatch(false)
    assert.equal(batch.state.pauses, 0)
    oneBatch(false)
    assert.equal(batch.state.pauses, 1)

    // 中间出现可达机台就清零
    batch.breaker.reset()
    oneBatch(false)
    oneBatch(false)
    oneBatch(true)
    oneBatch(false)
    oneBatch(false)
    assert.equal(batch.state.pauses, 1, '可达机台应清零累计')
  })

  await test('熔断: 夹着未认证/缺目录时不再被误判成断网暂停', async () => {
    const machines = Array.from({ length: 8 }, (_, i) => `东区/${i}A正检`)
    const root = await buildRoot(machines)
    // 8 台里 5 台不通（旧实现：连续 5 次不可达 → 暂停），
    // 但比例只有 5/8，远没到"整片断网"
    const plan = new Map<string, 'ok' | 'unreachable' | 'missing'>(
      machines.map((machine, index) => [
        machine,
        index < 5 ? 'unreachable' : 'ok',
      ]),
    )

    const runner = new ScanTaskRunner(
      {
        category: 'aoi',
        machines,
        date: '20261103',
        shift: '夜班',
        slots: [],
        types: ['色斑B-'],
      },
      {
        category: 'aoi',
        resolver: makeResolver(root, plan),
        load: { readConcurrency: 1, machineBatchSize: 8 },
      },
      () => undefined,
    )
    runner.start()
    await runner.waitSettled()
    const snap = runner.snapshot()

    assert.equal(snap.status, 'completed', `被暂停了：${snap.status}`)
    assert.ok(
      snap.branches.some((b) => b.status === 'hit'),
      '通的机台应该出图',
    )
  })

  await test('熔断: 一批只有 4 台时整批不通也能立刻暂停', async () => {
    // 真机上 AOI 是 2 台一批，10 台任务要跑 5 批才攒够样本，
    // 用户会觉得"断网了却半天不提示"。整批不通要在批尾自己下结论。
    const machines = Array.from({ length: 4 }, (_, i) => `东区/${i}A终检`)
    const root = await buildRoot(machines)
    const plan = new Map<string, 'ok' | 'unreachable' | 'missing'>(
      machines.map((machine) => [machine, 'unreachable']),
    )

    const runner = new ScanTaskRunner(
      {
        category: 'aoi',
        machines,
        date: '20261103',
        shift: '夜班',
        slots: [],
        types: ['色斑B-'],
      },
      {
        category: 'aoi',
        resolver: makeResolver(root, plan),
        load: { readConcurrency: 1, machineBatchSize: 4 },
      },
      () => undefined,
    )
    runner.start()
    await new Promise((resolve) => setTimeout(resolve, 300))

    const snap = runner.snapshot()
    assert.equal(snap.status, 'paused', `实际 ${snap.status}`)
    assert.equal(snap.pauseReason, 'network')
  })

  await test('熔断: 默认 2 台批次下连续多台不可达也会暂停', async () => {
    // 真机默认 machineBatchSize=2；旧判定要求"单批 >= 3 台"，永远不触发
    const machines = ['东区/1A终检', '东区/2A终检', '东区/3A终检']
    const root = await buildRoot(machines)
    const plan = new Map<string, 'ok' | 'unreachable' | 'missing' | 'auth'>(
      machines.map((machine) => [machine, 'unreachable']),
    )

    const runner = new ScanTaskRunner(
      {
        category: 'aoi',
        machines,
        date: '20261103',
        shift: '夜班',
        slots: [],
        types: ['色斑B-'],
      },
      {
        category: 'aoi',
        resolver: makeResolver(root, plan),
        load: { readConcurrency: 1, machineBatchSize: 2 },
      },
      () => undefined,
    )
    runner.start()
    await new Promise((resolve) => setTimeout(resolve, 300))

    const snap = runner.snapshot()
    assert.equal(snap.status, 'paused', `实际 ${snap.status}`)
    assert.equal(snap.pauseReason, 'network')

    runner.resume()
    await runner.waitSettled()
    assert.equal(runner.snapshot().status, 'completed')
  })

  await test('熔断: 未认证机台不会触发断网暂停', async () => {
    // 39 台未认证是现场常态；认证问题不是断网，不能把整个任务停掉
    const machines = ['东区/1A正检', '东区/2A正检', '东区/3A正检']
    const root = await buildRoot(machines)
    const plan = new Map<string, 'ok' | 'unreachable' | 'missing' | 'auth'>(
      machines.map((machine) => [machine, 'auth']),
    )

    const runner = new ScanTaskRunner(
      {
        category: 'aoi',
        machines,
        date: '20261103',
        shift: '夜班',
        slots: [],
        types: ['色斑B-'],
      },
      {
        category: 'aoi',
        resolver: makeResolver(root, plan),
        load: { readConcurrency: 1, machineBatchSize: 2 },
      },
      () => undefined,
    )
    runner.start()
    await runner.waitSettled()

    const snap = runner.snapshot()
    assert.equal(snap.status, 'completed', `被误暂停：${snap.status}`)
    assert.ok(
      snap.branches.every((b) => b.unreachableReason === 'auth'),
      '应全部标记为未认证',
    )
  })

  await test('熔断: 整片不可达时仍然会暂停，提示连 JA-PDA', async () => {
    const machines = Array.from({ length: 10 }, (_, i) => `东区/${i}A背检`)
    const root = await buildRoot(machines)
    const plan = new Map<string, 'ok' | 'unreachable' | 'missing'>(
      machines.map((machine) => [machine, 'unreachable']),
    )

    const runner = new ScanTaskRunner(
      {
        category: 'aoi',
        machines,
        date: '20261103',
        shift: '夜班',
        slots: [],
        types: ['色斑B-'],
      },
      {
        category: 'aoi',
        resolver: makeResolver(root, plan),
        load: { readConcurrency: 1, machineBatchSize: 10 },
      },
      () => undefined,
    )
    runner.start()
    await new Promise((resolve) => setTimeout(resolve, 300))

    const snap = runner.snapshot()
    assert.equal(snap.status, 'paused', `实际 ${snap.status}`)
    assert.equal(snap.pauseReason, 'network')

    // 继续之后要能跑完：resume 会清空样本窗口，不会再被旧样本拉住
    runner.resume()
    await runner.waitSettled()
    assert.equal(runner.snapshot().status, 'completed')
  })

  await test('进度: 断链机台也算做完，阶段不会一直挂在"探测目录"', async () => {
    const machines = ['东区/1A正检', '东区/2A正检']
    const root = await buildRoot(machines)
    // 第一台成功、第二台不可达：旧口径下 probedMachines 永远到不了 2
    const runner = new ScanTaskRunner(
      {
        category: 'aoi',
        machines,
        date: '20261103',
        shift: '夜班',
        slots: [],
        types: ['色斑B-'],
      },
      {
        category: 'aoi',
        resolver: makeResolver(
          root,
          new Map<string, 'ok' | 'unreachable' | 'missing'>([
            ['东区/1A正检', 'ok'],
            ['东区/2A正检', 'missing'],
          ]),
        ),
        load: { readConcurrency: 1, machineBatchSize: 2 },
      },
      () => undefined,
    )
    runner.start()
    await runner.waitSettled()

    const snap = runner.snapshot()
    assert.equal(snap.status, 'completed')
    assert.equal(snap.progress.machinesPending, 0, '两台都该有结论了')
    assert.equal(snap.progress.phase, 'done')
  })
}

/* ---------------------------------------------------------------- 日志 */

const logFormatTests = async () => {
  await test('log: 文件名、日期解析与 7 天保留', async () => {
    assert.equal(logFileName('2026-11-04'), 'quickfetch-2026-11-04.log')
    assert.equal(parseLogDay('quickfetch-2026-11-04.log'), '2026-11-04')
    assert.equal(parseLogDay('other.log'), null)
    assert.equal(parseLogDay('quickfetch-2026-02-31.log'), null)
    assert.equal(retentionCutoffDay('2026-11-04', 7), '2026-10-29')
    assert.equal(retentionCutoffDay('2026-01-02', 7), '2025-12-27')
    assert.equal(retentionCutoffDay('2024-03-01', 7), '2024-02-24')
    assert.equal(isLogDayExpired('2026-10-29', '2026-11-04', 7), false)
    assert.equal(isLogDayExpired('2026-10-28', '2026-11-04', 7), true)
  })

  await test('log: 单行格式固定且 meta 换行不拆行', async () => {
    const at = new Date(2026, 10, 4, 10, 23, 45, 123)
    const line = formatLogLine(
      'info',
      'scan',
      'scan.start',
      { taskId: 't1' },
      at,
    )

    assert.equal(
      line,
      '2026-11-04 10:23:45.123 | INFO  | scan | scan.start | {"taskId":"t1"}',
    )

    const multiline = formatLogLine(
      'info',
      'test',
      'line',
      { text: 'a\nb' },
      at,
    )
    assert.equal(multiline.split('\n').length, 1)
  })

  await test('log: 序列化 Error/循环引用/字节/长字符串/大数组', async () => {
    const error = Object.assign(new Error('boom'), {
      code: 'ETIMEDOUT',
      errno: -110,
      syscall: 'scandir',
      path: '\\\\10.1.1.2\\SaveImages',
    })
    const serializedError = serializeLogValue(error) as Record<string, unknown>
    assert.equal(serializedError.name, 'Error')
    assert.equal(serializedError.message, 'boom')
    assert.equal(serializedError.code, 'ETIMEDOUT')
    assert.equal(serializedError.errno, -110)
    assert.equal(serializedError.syscall, 'scandir')
    assert.equal(serializedError.path, '\\\\10.1.1.2\\SaveImages')
    assert.match(String(serializedError.stack), /boom/)

    const circular: Record<string, unknown> = {}
    circular.self = circular
    const serializedCircular = serializeLogValue(circular) as Record<
      string,
      unknown
    >
    assert.equal(serializedCircular.self, '[Circular]')

    const bytes = serializeLogValue(new Uint8Array(1024)) as Record<
      string,
      unknown
    >
    assert.equal(bytes.type, 'Uint8Array')
    assert.equal(bytes.byteLength, 1024)

    const long = serializeLogValue('x'.repeat(1500))
    assert.match(String(long), /\+500 chars/)

    const many = serializeLogValue(
      Array.from({ length: 100 }, (_, index) => index),
    ) as unknown[]
    assert.equal(many.length, 21)
    assert.equal(many[20], '[+80 more]')
  })
}

const loggerRuntimeTests = async () => {
  await test('log: 关闭不写、开启写入、跨天分文件、close 幂等', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qf-log-'))
    let now = new Date(2026, 10, 4, 10, 0, 0)
    const instance = createLogger({
      dir,
      now: () => now,
      flushIntervalMs: 10,
    })

    instance.info('test', 'disabled', {})
    await instance.flush()

    const before = await readdir(dir).catch(() => [] as string[])
    assert.equal(before.length, 0)

    instance.setEnabled(true)
    instance.info('test', 'one', { a: 1 })

    now = new Date(2026, 10, 5, 10, 0, 0)
    instance.info('test', 'two', { b: 2 })
    await instance.flush()

    const day1 = await readFile(join(dir, logFileName('2026-11-04')), 'utf8')
    const day2 = await readFile(join(dir, logFileName('2026-11-05')), 'utf8')

    assert.match(day1, /log\.enabled/)
    assert.match(day1, /test \| one/)
    assert.doesNotMatch(day1, /test \| two/)
    assert.match(day2, /test \| two/)

    await instance.close(200)
    await instance.close(200)

    const closedLength = day2.length
    instance.info('test', 'after-close', {})
    await instance.flush()

    const day2After = await readFile(
      join(dir, logFileName('2026-11-05')),
      'utf8',
    )
    assert.match(day2After, /log\.session\.end/)
    assert.ok(day2After.length >= closedLength)
    assert.doesNotMatch(day2After, /after-close/)
  })

  await test('log: 清理只删过期且匹配命名的文件', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qf-prune-'))
    const old1 = logFileName('2026-10-27')
    const old2 = logFileName('2026-10-28')
    const keep = logFileName('2026-10-29')
    const today = logFileName('2026-11-04')

    for (const name of [old1, old2, keep, today]) {
      await writeFile(join(dir, name), 'x')
    }
    await writeFile(join(dir, 'notes.txt'), 'keep me')

    const removed = await pruneOldLogs(dir, '2026-11-04', 7)
    assert.deepEqual(removed, [old1, old2])

    const left = (await readdir(dir)).sort()
    assert.deepEqual(left, [keep, today, 'notes.txt'].sort())
  })
}

const diagnosisTests = async () => {
  const readResult = (
    status: DirReadResult['status'],
    extra: Partial<DirReadResult> = {},
  ): DirReadResult => ({
    status,
    dirs: [],
    files: [],
    elapsedMs: 0,
    ...extra,
  })

  await test('诊断: 读取状态 → 不可达原因是唯一映射', async () => {
    assert.deepEqual(classifyReadStatus('unreachable'), {
      reason: 'network',
      networkSample: true,
    })
    assert.deepEqual(classifyReadStatus('unreadable'), {
      reason: 'auth',
      networkSample: false,
    })
    assert.deepEqual(classifyReadStatus('denied'), {
      reason: 'denied',
      networkSample: false,
    })
    assert.deepEqual(classifyReadStatus('missing'), { networkSample: false })

    // 越靠近主机的失败优先
    assert.equal(
      classifyFailureStatuses(['missing', 'denied']).reason,
      'denied',
    )
    assert.equal(
      classifyFailureStatuses(['denied', 'unreadable']).reason,
      'auth',
    )
    assert.equal(
      classifyFailureStatuses(['unreadable', 'unreachable']).reason,
      'network',
    )
  })

  await test('诊断: 前缀失败只在一处翻译（EL/LXT/PL 共用）', async () => {
    // 成功读取：没有失败项，交给 resolver 自己拼「目录/共享名缺失」
    assert.equal(
      describePrefixFailure({
        statuses: ['ok'],
        layer: 'EL',
        network: { subject: 'A01-A' },
        auth: { subject: '\\\\host\\share' },
        denied: { subject: 'A01-A/EL' },
      }),
      null,
    )

    const network = describePrefixFailure({
      statuses: ['missing', 'unreachable'],
      layer: '共享名',
      network: { subject: '\\\\host', code: 'ETIMEDOUT' },
      auth: { subject: '\\\\host', style: 'share-unreadable' },
      denied: { subject: '\\\\host', between: ' 共享' },
    })
    assert.equal(network?.ok, false)
    assert.equal(network?.unreachable, 'network')
    assert.equal(network?.brokenAt, '共享名')
    assert.match(network?.reason ?? '', /不可达（ETIMEDOUT）/)

    // 共享根读不通用 share-unreadable 的说法，与 EL 的目录读取失败区分
    const auth = describePrefixFailure({
      statuses: ['unreadable'],
      layer: '机台标识',
      network: { subject: '\\\\host' },
      auth: { subject: '\\\\host', style: 'share-unreadable' },
      denied: { subject: '\\\\host' },
    })
    assert.equal(auth?.unreachable, 'auth')
    assert.equal(auth?.brokenAt, '机台标识')
    assert.match(auth?.reason ?? '', /共享读不通/)

    const denied = describePrefixFailure({
      statuses: ['denied'],
      layer: '共享名',
      network: { subject: '\\\\host' },
      auth: { subject: '\\\\host', style: 'share-unreadable' },
      denied: { subject: '\\\\host', between: ' 共享' },
    })
    assert.equal(denied?.unreachable, 'denied')
    assert.match(denied?.reason ?? '', /共享的权限/)
  })

  await test('诊断: 逐目录失败文案与断网样本', async () => {
    const network = describeLeafFailure({
      result: readResult('unreachable', { code: 'ETIMEDOUT' }),
      where: '\\\\host\\share',
      brokenAt: '日期',
    })
    assert.equal(network.status, 'unreachable')
    assert.equal(network.reason, 'network')
    assert.equal(network.networkSample, true)
    assert.match(network.message, /不可达（ETIMEDOUT）/)
    assert.match(network.message, /JA-PDA/)

    const auth = describeLeafFailure({
      result: readResult('unreadable'),
      where: '\\\\host\\share',
      brokenAt: '日期',
    })
    assert.equal(auth.reason, 'auth')
    assert.equal(auth.networkSample, false)
    assert.match(auth.message, /未认证/)
    assert.match(auth.message, /然后重新扫描/)

    const denied = describeLeafFailure({
      result: readResult('denied'),
      where: '\\\\host\\share',
      brokenAt: '类型',
    })
    assert.equal(denied.reason, 'denied')
    assert.match(denied.message, /该共享的读权限/)

    const missing = describeLeafFailure({
      result: readResult('missing'),
      where: '\\\\host\\share',
      brokenAt: '类型',
      detail: { expected: '8', actual: ['9', '10'] },
    })
    assert.equal(missing.status, 'missing')
    assert.equal(missing.missingName, '8')
    assert.match(missing.message, /实际存在：9、10/)

    const elMissing = describeLeafFailure({
      result: readResult('missing'),
      where: 'A01-A',
      brokenAt: 'EL',
    })
    assert.equal(elMissing.missingName, 'EL')
  })

  await test('诊断: 入口读取错误文案统一', async () => {
    const enoent = Object.assign(new Error('missing'), { code: 'ENOENT' })
    const eacces = Object.assign(new Error('denied'), { code: 'EACCES' })

    assert.equal(
      describeAccessError(enoent, 'D:\\entry', { noun: '入口目录' }),
      '入口目录不存在或已被移动：D:\\entry，请重新选择',
    )
    assert.match(
      describeAccessError(eacces, 'D:\\entry', {
        permissionSuffix: '共享目录访问权限',
      }),
      /请检查共享目录访问权限/,
    )
  })
}

const shareProbeTests = async () => {
  const result = (
    status: DirReadResult['status'],
    dirs: string[] = [],
  ): DirReadResult => ({
    status,
    dirs,
    files: [],
    elapsedMs: 0,
  })

  const parseCompactDate = (value: string): number | null => {
    if (!/^\d{8}$/.test(value)) return null

    return Date.UTC(
      Number(value.slice(0, 4)),
      Number(value.slice(4, 6)) - 1,
      Number(value.slice(6, 8)),
    )
  }

  await test('共享探测: 两步读取与 30 天日期窗口', async () => {
    const calls: string[] = []
    const read = async (path: string): Promise<DirReadResult> => {
      calls.push(path)
      return path.endsWith('A-01-B')
        ? result('ok', ['20261104', '20261010', '20260901'])
        : result('ok')
    }

    const candidate = await readShareCandidate({
      host: '\\\\10.108.8.230',
      share: 'SaveImages',
      child: 'A-01-B',
      taskDate: '20261104',
      parseDate: parseCompactDate,
      read,
    })

    assert.equal(candidate.status, 'ok')
    assert.equal(candidate.rootStatus, 'ok')
    assert.equal(candidate.hasTaskDate, true)
    assert.equal(candidate.hasRecentDate, true)
    assert.equal(calls.length, 2)

    const rootOnly: string[] = []
    const unreadable = await readShareCandidate({
      host: '\\\\10.108.8.230',
      share: 'el',
      child: 'A-01-B',
      taskDate: '20261104',
      parseDate: parseCompactDate,
      read: async (path) => {
        rootOnly.push(path)
        return result('unreadable')
      },
    })

    assert.equal(unreadable.rootStatus, 'unreadable')
    assert.equal(unreadable.status, 'unreadable')
    assert.equal(unreadable.hasTaskDate, false)
    assert.equal(rootOnly.length, 1, '共享根读不通时不应再读固定子目录')
  })

  await test('共享探测: 网络失败重试一次', async () => {
    let calls = 0
    const read = async (): Promise<DirReadResult> => {
      calls += 1
      return calls === 1 ? result('unreachable') : result('ok')
    }

    const probed = await probeSharePath('\\\\10.108.8.230\\el', read)

    assert.equal(probed.status, 'ok')
    assert.equal(calls, 2)
  })
}

const scanParamsTests = async () => {
  await test('类别 descriptor: 清单穷尽且默认配置形状一致', async () => {
    assert.deepEqual(
      [...SCAN_CATEGORIES].sort(),
      ['aoi', 'el', 'lxt', 'pl'],
      '类别清单必须覆盖全部扫描类别',
    )

    const settings = defaultSettings()

    for (const category of SCAN_CATEGORIES) {
      const meta = SCAN_CATEGORY_META[category]
      assert.ok(meta.label && meta.networkHint, category)
      assert.ok(meta.typePlaceholder && meta.searchPlaceholder, category)
      assert.ok(
        Array.isArray(settings.categories[category].typeCatalog),
        `${category} 的类型清单不在配置里`,
      )
    }
  })

  await test('会话时序: 指纹变化只在用户改范围时清结果', async () => {
    assert.equal(decideSignatureChange(null, 'a', 'completed'), 'adopt')
    assert.equal(decideSignatureChange('a', 'a', 'completed'), 'ignore')

    assert.equal(decideSignatureChange('a', 'b', 'completed'), 'reset')
    assert.equal(decideSignatureChange('a', 'b', 'interrupted'), 'reset')
    assert.equal(decideSignatureChange('a', 'b', 'running'), 'adopt')
    assert.equal(decideSignatureChange('a', 'b', null), 'adopt')

    assert.equal(decideSignatureChange('b', 'b', 'completed'), 'ignore')
  })

  await test('EL picker: 机台映射保持纯机台名', async () => {
    const mapped = elPickableMachines([
      { name: 'A02-A', plant: 'east' },
      { name: 'B01', plant: 'west' },
    ])

    assert.deepEqual(mapped[0], {
      plant: 'east',
      name: 'A02-A',
      key: 'A02-A',
      host: '',
      share: null,
      stale: false,
    })
    assert.ok(
      mapped.every((item) => !item.key.includes('/')),
      'key 带斜杠会让 elPlantOf 失配并清空选中',
    )
    assert.equal(mapped[1].plant, 'west')
  })
}

const aoiTests = async () => {
  const fakeHost = '\\\\10.108.9.132'
  const hosts = () => new Map([['东区/1A正检', fakeHost]])

  await test('AOI: 默认读 SaveImages，局部读 SaveSmallImages', async () => {
    const whole = createAoiResolver({ hosts: hosts() })
    assert.equal(whole.shape.baseName, AOI_IMAGE_DIRS.whole)
    assert.equal(whole.shape.baseName, 'SaveImages')

    const wholeResolved = await whole.resolve('东区/1A正检')
    assert.equal(wholeResolved.ok, true)
    if (!wholeResolved.ok) return
    assert.equal(wholeResolved.base, join(fakeHost, 'SaveImages'))
    assert.deepEqual(
      whole.segments(
        '东区/1A正检',
        join(wholeResolved.base, '20261103', '20.5', '色斑B-'),
      ),
      ['东区', '1A正检', '20261103', '20.5', '色斑B-'],
      '展示路径里不应出现共享名',
    )

    const partial = createAoiResolver({ hosts: hosts(), imageKind: 'partial' })
    assert.equal(partial.shape.baseName, 'SaveSmallImages')
    const partialResolved = await partial.resolve('东区/1A正检')
    assert.equal(partialResolved.ok, true)
    if (!partialResolved.ok) return
    assert.equal(partialResolved.base, join(fakeHost, 'SaveSmallImages'))
  })

  await test('AOI: 缺省 imageKind 按整张扫描图处理（老历史记录）', async () => {
    const resolver = createAoiResolver({ hosts: hosts() })
    assert.equal(
      resolver.shape.baseName,
      AOI_IMAGE_DIRS[DEFAULT_AOI_IMAGE_KIND],
    )
  })

  await test('AOI: 机台不在入口里时仍在共享名处断链', async () => {
    const resolver = createAoiResolver({ hosts: new Map() })

    assert.ok(resolver.validate(), '没有机台时 validate 必须报错')
    const resolved = await resolver.resolve('东区/1A正检')
    assert.equal(resolved.ok, false)
    if (resolved.ok) return
    assert.equal(resolved.brokenAt, '共享名')
  })

  await test('AOI: 整体/局部各自只读到对应目录的图', async () => {
    const { ScanTaskRunner } = await import('../src/main/services/scanner/task')
    const root = await mkdtemp(join(tmpdir(), 'qf-aoi-kind-'))

    // 真机上第二层是两个同级目录；这里用临时目录冒充主机
    const wholeDir = join(root, 'SaveImages', '20261103', '20.5', '色斑B-')
    const partialDir = join(
      root,
      'SaveSmallImages',
      '20261103',
      '20.5',
      '色斑B-',
    )
    await mkdirP(wholeDir, { recursive: true })
    await mkdirP(partialDir, { recursive: true })
    await writeFile(join(wholeDir, 'A02_1.bmp'), 'x')
    await writeFile(join(partialDir, 'A02_1.jpg'), 'x')

    const scan = async (imageKind: 'whole' | 'partial') => {
      const runner = new ScanTaskRunner(
        {
          category: 'aoi',
          machines: ['东区/1A正检'],
          date: '20261103',
          shift: '夜班',
          slots: [],
          types: ['色斑B-'],
        },
        {
          category: 'aoi',
          resolver: createAoiResolver({
            hosts: new Map([['东区/1A正检', root]]),
            imageKind,
          }),
          load: { readConcurrency: 2, machineBatchSize: 2 },
        },
        () => undefined,
      )

      runner.start()
      await runner.waitSettled()

      return runner
    }

    const whole = await scan('whole')
    const wholeImages = whole.getImages()
    assert.equal(wholeImages.length, 1)
    assert.ok(wholeImages[0].name.endsWith('.bmp'), wholeImages[0].name)

    const partial = await scan('partial')
    const partialImages = partial.getImages()
    assert.equal(partialImages.length, 1)
    assert.ok(partialImages[0].name.endsWith('.jpg'), partialImages[0].name)
    assert.equal(
      partial.snapshot().progress.dirsScanned,
      1,
      '只计叶子类型目录，不把中间层 SaveSmallImages/日期/时段算入',
    )
  })

  await test('扫描目录计数: dirsScanned 只计叶子类型目录且不超过笛卡尔积', async () => {
    const { ScanTaskRunner } = await import('../src/main/services/scanner/task')
    const root = await mkdtemp(join(tmpdir(), 'qf-pl-dirs-'))

    // 2 机台 × 2 时段 × 2 等级 × 2 类型 = 16 笛卡尔积；实际仅创建 3 个叶子类型目录（2 含图 + 1 空）
    const leaf1 = join(
      root,
      'm1',
      'pl-1c',
      'Matting',
      '2026.11.26',
      '1C',
      '白班',
      '08',
      'Fail',
      'A',
      '脏污',
    )
    const leaf2 = join(
      root,
      'm1',
      'pl-1c',
      'Matting',
      '2026.11.26',
      '1C',
      '白班',
      '08',
      'Fail',
      'B',
      '划伤',
    )
    const leafEmpty = join(
      root,
      'm2',
      'pl-2c',
      'Matting',
      '2026.11.26',
      '2C',
      '白班',
      '09',
      'Fail',
      'A',
      '脏污',
    )
    await mkdirP(leaf1, { recursive: true })
    await mkdirP(leaf2, { recursive: true })
    await mkdirP(leafEmpty, { recursive: true })
    await writeFile(join(leaf1, '1.jpg'), 'a')
    await writeFile(join(leaf2, '2.jpg'), 'b')

    const runner = new ScanTaskRunner(
      {
        category: 'pl',
        machines: ['西区/1C', '西区/2C'],
        date: '20261126',
        shift: '白班',
        slots: ['08', '09'],
        levels: ['A', 'B'],
        types: ['脏污', '划伤'],
      },
      {
        category: 'pl',
        resolver: createPlResolver({
          hosts: new Map([
            ['西区/1C', join(root, 'm1')],
            ['西区/2C', join(root, 'm2')],
          ]),
          shares: new Map([
            ['西区/1C', 'pl-1c'],
            ['西区/2C', 'pl-2c'],
          ]),
          date: '20261126',
          onShare: () => undefined,
        }),
        load: { readConcurrency: 2, machineBatchSize: 2 },
      },
      () => undefined,
    )

    runner.start()
    await runner.waitSettled()

    const snap = runner.snapshot()
    assert.equal(
      snap.progress.dirsScanned,
      3,
      '仅统计实际读取到的 3 个叶子类型目录',
    )
    assert.equal(snap.progress.dirsHit, 2, '其中 2 个目录命中图片')
    assert.ok(snap.progress.dirsScanned <= 16, '有效目录不得超过笛卡尔积组合数')
  })

  await test('检测面: 机台名的判定', async () => {
    assert.equal(aoiSideOfName('1A正检'), 'front')
    assert.equal(aoiSideOfName('10B背检'), 'back')
    assert.equal(aoiSideOfName('1A'), null)
  })
}

const settingsContractTests = async () => {
  await test('配置契约: v2 默认形状与四类 categories', async () => {
    const settings = defaultSettings()

    assert.equal(settings.version, 2)
    assert.equal(isAppSettings(settings), true)
    assert.equal(isAppSettings({ ...settings, version: 1 }), false)

    // 旧的顶层字段必须已经消失
    assert.equal('rootPath' in settings, false)
    assert.equal('entry' in settings, false)
    assert.equal('machines' in settings, false)
    assert.equal('updatedAt' in settings, false)

    for (const key of ['el', 'lxt', 'pl', 'aoi'] as const) {
      const category = settings.categories[key]
      assert.deepEqual(category, {
        entryRoot: null,
        machines: [],
        skipped: [],
        updatedAt: null,
        typeCatalog: [],
        typeGroups: {},
      })
    }
  })

  await test('配置契约: 四类 normalize 与 typeCatalog 保留', async () => {
    const el = normalizeEl({
      entryRoot: '/mnt/DC',
      machines: [
        { name: 'A01-A', plant: 'west' },
        { name: 'B02-B' },
        { name: 'not-a-plant' },
      ],
      typeCatalog: [' 色差 ', '色差', '', '脏污'],
      updatedAt: '2026-11-06T00:00:00.000Z',
    })

    assert.equal(el.entryRoot, '/mnt/DC')
    // 厂区按首字母重算，不信任文件里的 plant；认不出厂区的目录丢弃
    assert.deepEqual(el.machines, [
      { name: 'A01-A', plant: 'east' },
      { name: 'B02-B', plant: 'west' },
    ])
    assert.deepEqual(el.typeCatalog, ['色差', '脏污'])
    assert.equal(el.updatedAt, '2026-11-06T00:00:00.000Z')
    assert.deepEqual(el.skipped, [])

    const lxt = normalizeLxt({
      entryRoot: '\\\\10.0.0.1\\share',
      machines: [
        { plant: '东区', name: '1A', host: '\\\\10.0.0.1', share: 'el' },
        { plant: '东区', name: '1A', host: '\\\\10.0.0.2', share: null },
      ],
      skipped: [{ plant: '东区', file: 'x.lnk', reason: '坏了' }],
      typeCatalog: ['色差'],
    })

    assert.equal(lxt.machines.length, 1, '同一「厂区/机台」只保留一台')
    assert.equal(lxt.machines[0].key, '东区/1A')
    assert.equal(lxt.machines[0].share, 'el')
    assert.equal(lxt.skipped.length, 1)
    assert.deepEqual(lxt.typeCatalog, ['色差'], '机台刷新不能吞掉类型清单')

    const pl = normalizePl({ machines: [], typeCatalog: ['脏污'] })
    assert.deepEqual(pl.typeCatalog, ['脏污'])
    assert.equal(pl.entryRoot, null)

    const aoi = normalizeAoi({
      machines: [
        { plant: '东区', name: '1A正检', host: '\\\\10.0.0.3', share: 'el' },
      ],
    })
    assert.equal(aoi.machines[0].share, null, 'AOI 的 share 恒为 null')
  })

  await test('配置契约: 类型清单 trim / 去重 / 保序与分组过滤', async () => {
    assert.deepEqual(normalizeTypeCatalog(undefined), [])
    assert.deepEqual(normalizeTypeCatalog([' b ', 'a', 'b', '', 3]), ['b', 'a'])
    assert.deepEqual(
      normalizeTypeGroups(
        {
          ' NG_脏污_B ': ' 脏污 ',
          NG_脏污_C: '脏污',
          黑边: '  ',
          不存在的类型: '脏污',
        },
        ['NG_脏污_B', 'NG_脏污_C', '黑边'],
      ),
      {
        NG_脏污_B: '脏污',
        NG_脏污_C: '脏污',
      },
    )
  })
}

const updateTests = async () => {
  await test('自动更新: 安装方式按卸载器判断', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qf-update-mode-'))

    assert.equal(detectInstallModeFromDir(dir, 'QuickFetch'), 'portable')

    await writeFile(join(dir, 'Uninstall QuickFetch.exe'), '')

    assert.equal(detectInstallModeFromDir(dir, 'QuickFetch'), 'installed')
  })

  await test('自动更新: 偏好默认开启且严格布尔', async () => {
    assert.equal(normalizePreferences(undefined).updateAutoCheckEnabled, true)
    assert.equal(
      normalizePreferences({ updateAutoCheckEnabled: false })
        .updateAutoCheckEnabled,
      false,
    )
    assert.equal(
      normalizePreferences({ updateAutoCheckEnabled: 'false' as never })
        .updateAutoCheckEnabled,
      true,
    )
  })

  await test('自动更新: 状态机与任务阻塞', async () => {
    let state = initialState('3.4.0', 'installed')

    assert.equal(state.phase, 'idle')

    state = reduceUpdateState(state, {
      type: 'check-started',
      manual: true,
      at: 1,
    })
    assert.equal(state.phase, 'checking')
    assert.equal(state.lastCheckManual, true)

    state = reduceUpdateState(state, {
      type: 'update-available',
      version: '3.5.0',
      releaseDate: null,
      at: 2,
    })
    assert.equal(state.phase, 'available')
    assert.equal(state.availableVersion, '3.5.0')

    state = reduceUpdateState(state, { type: 'download-started' })
    state = reduceUpdateState(state, {
      type: 'download-progress',
      percent: 42.4,
      transferred: 10,
      total: 100,
      bytesPerSecond: 5,
    })
    assert.equal(state.percent, 42)

    state = reduceUpdateState(state, { type: 'downloaded' })
    assert.equal(state.phase, 'downloaded')
    assert.equal(state.canInstall, true)

    state = reduceUpdateState(state, {
      type: 'tasks',
      blocked: true,
      reason: '有任务',
    })
    assert.equal(state.canInstall, false)

    state = reduceUpdateState(state, {
      type: 'tasks',
      blocked: false,
      reason: null,
    })
    assert.equal(state.canInstall, true)

    let portable = initialState('3.4.0', 'portable')

    portable = reduceUpdateState(portable, {
      type: 'update-available',
      version: '3.5.0',
      releaseDate: null,
      at: 1,
    })
    portable = reduceUpdateState(portable, { type: 'downloaded' })
    assert.equal(portable.canInstall, false, '免安装版任何时候都不能自动安装')
  })

  await test('自动更新: 任务闸门文案', async () => {
    assert.equal(describeTaskBlock(false, false).blocked, false)
    assert.match(describeTaskBlock(true, false).reason ?? '', /扫描任务/)
    assert.match(describeTaskBlock(false, true).reason ?? '', /复制任务/)
    assert.match(describeTaskBlock(true, true).reason ?? '', /扫描和复制/)
  })

  await test('自动更新: IPC 摘要不记录参数', async () => {
    assert.deepEqual(summarizeIpcArgs('checkForUpdates', []), {})
    assert.deepEqual(summarizeIpcArgs('installUpdate', []), {})
  })

  await test('自动更新: 瞬时错误重试与文案', async () => {
    assert.equal(
      isTransientCheckError(new Error('500 "method: GET"')),
      true,
      '发版后 CDN 的 5xx 应重试',
    )
    assert.equal(
      isTransientCheckError(new Error('net::ERR_HTTP_RESPONSE_CODE_FAILURE')),
      true,
    )
    assert.equal(
      isTransientCheckError(new Error('404 Not Found')),
      false,
      '缺 latest.yml 重试没有意义',
    )

    assert.match(
      describeUpdateError(new Error('500 "method: GET"')),
      /GitHub 暂时不可用/,
    )
    assert.match(
      describeUpdateError(new Error('getaddrinfo ENOTFOUND github.com')),
      /无法连接 GitHub Releases/,
    )
    assert.match(
      describeUpdateError(new Error('404 Not Found')),
      /缺少更新信息/,
    )
    assert.match(
      describeUpdateError(
        new Error(
          "ENOENT: no such file or directory, open 'C:\\Users\\demo\\QuickFetch\\resources\\app-update.yml'",
        ),
      ),
      /免安装版不支持自动检查更新/,
    )
    assert.ok(
      !describeUpdateError(
        new Error(
          "ENOENT: no such file or directory, open 'C:\\Users\\demo\\QuickFetch\\resources\\app-update.yml'",
        ),
      ).includes('C:\\Users'),
      '不应把本机绝对路径暴露给用户',
    )
    assert.match(
      describeUpdateError(
        new Error(
          "ENOENT: no such file or directory, open 'C:\\Users\\demo\\other.yml'",
        ),
      ),
      /更新所需文件缺失/,
    )
    assert.ok(
      !describeUpdateError(
        new Error("EUNKNOWN: failed, open 'C:\\secret\\file'"),
      ).includes('C:\\secret'),
      '兜底报错同样剥离本机路径',
    )
  })
}

const taskTableTests = async () => {
  await test('任务表: 只淘汰最早的已结束任务', async () => {
    type FakeTask = { id: string; createdAt: number; final: boolean }
    const evicted: string[] = []
    const table = createTaskTable<FakeTask>({
      max: 2,
      isFinal: (task) => task.final,
      onEvict: (task) => evicted.push(task.id),
    })

    table.add({ id: 'old', createdAt: 1, final: true })
    table.add({ id: 'running', createdAt: 2, final: false })
    table.add({ id: 'new', createdAt: 3, final: true })

    assert.deepEqual(evicted, ['old'])
    assert.equal(table.size(), 2)
    assert.equal(table.get('old'), null)
    assert.equal(table.get('running')?.id, 'running')
    assert.deepEqual(
      table.values().map((task) => task.id),
      ['running', 'new'],
    )
  })
}

const copyReadModelTests = async () => {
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

  await test('复制 read model: done / percent / 有效目录只算一次', async () => {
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

  await test('复制 read model: canCopy 只看扫描、勾选、目录与忙碌', async () => {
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

  await test('复制 read model: 复制快照按类别隔离', async () => {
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
}

const historyStoreTests = async () => {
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

  await test('历史 store: 资格判定、原子落盘与读取', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qf-history-'))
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

  await test('历史 store: 裁剪只删最旧且保留条数生效', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qf-history-trim-'))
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

  await test('历史 store: 恢复快照的预览上限与实时一致', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qf-history-preview-'))
    const store = createHistoryStore(dir)
    const images = Array.from({ length: 201 }, (_, index) => image(index))

    await store.saveRecord(task('preview', 'completed', 201), images)
    const record = await store.readRecord('preview')

    assert.ok(record)
    assert.equal(toTask(record).preview.length, 200)
    assert.equal(toTask(record).totalImages, 201)
  })

  await test('类别归一化: 非法/缺省回落 el，合法值原样返回', async () => {
    for (const value of [undefined, null, '', 'unknown', 123, {}]) {
      assert.equal(normalizeScanCategory(value), 'el')
    }
    for (const category of SCAN_CATEGORIES) {
      assert.equal(normalizeScanCategory(category), category)
    }
  })

  await test('历史读取: 老记录缺 category 时补成 el', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qf-history-category-'))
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

  await test('历史读取: 不认识的 category 回落 el', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qf-history-category-bad-'))
    const store = createHistoryStore(dir)
    const legacy = task('bad-category', 'completed')

    ;(legacy.params as { category?: string }).category = 'unknown'
    await store.saveRecord(legacy, [image(0)])

    const record = await store.readRecord('bad-category')

    assert.ok(record)
    assert.equal(toTask(record).params.category, 'el')
  })
}

const logIpcTests = async () => {
  await test('log: IPC 参数摘要不输出大字节/大数组', async () => {
    const excel = summarizeIpcArgs('saveExcel', [
      { defaultName: 'a.xlsx', data: new Uint8Array(1024 * 1024) },
    ])
    assert.equal(excel.dataBytes, 1024 * 1024)
    assert.ok(JSON.stringify(excel).length < 500)

    const scan = summarizeIpcArgs('createScanTask', [
      {
        category: 'el',
        date: '20261104',
        shift: '白班',
        machines: ['A', 'B', 'C', 'D', 'E', 'F'],
        slots: ['8.5'],
        types: ['NG_脏污'],
      },
    ])
    const machines = scan.machines as { count: number; sample: unknown[] }
    assert.equal(machines.count, 6)
    assert.equal(machines.sample.length, 5)

    const copy = summarizeIpcArgs('startCopyTask', [
      't1',
      'C:/out',
      { layout: 'flat', conflict: 'rename', machines: ['A'] },
    ])
    assert.equal(copy.taskId, 't1')
    assert.equal(copy.targetDir, 'C:/out')
    assert.equal(copy.layout, 'flat')

    const circular: Record<string, unknown> = {}
    circular.self = circular
    assert.doesNotThrow(() => summarizeIpcArgs('setTypeCatalog', [circular]))
  })

  await test('settings: debugLogEnabled 只认严格布尔值', async () => {
    assert.equal(normalizePreferences(undefined).debugLogEnabled, false)
    assert.equal(normalizePreferences({}).debugLogEnabled, false)
    assert.equal(
      normalizePreferences({ debugLogEnabled: true }).debugLogEnabled,
      true,
    )
    assert.equal(
      normalizePreferences({ debugLogEnabled: 'true' as never })
        .debugLogEnabled,
      false,
    )
  })

  await test('settings: performanceProfile 归一化与 copyBatchSize 5-20 步长 1 截断', async () => {
    const defaults = normalizePreferences(undefined)
    assert.equal(defaults.performanceProfile, 'standard')
    assert.equal(defaults.copyBatchSize, 5)

    assert.equal(
      normalizePreferences({ performanceProfile: 'low' }).performanceProfile,
      'low',
    )
    assert.equal(
      normalizePreferences({ performanceProfile: 'high' }).performanceProfile,
      'high',
    )
    assert.equal(
      normalizePreferences({ performanceProfile: 'turbo' as never })
        .performanceProfile,
      'standard',
    )

    assert.equal(normalizePreferences({ copyBatchSize: 1 }).copyBatchSize, 5)
    assert.equal(normalizePreferences({ copyBatchSize: 8 }).copyBatchSize, 8)
    assert.equal(normalizePreferences({ copyBatchSize: 8.6 }).copyBatchSize, 9)
    assert.equal(normalizePreferences({ copyBatchSize: 15 }).copyBatchSize, 15)
    assert.equal(normalizePreferences({ copyBatchSize: 50 }).copyBatchSize, 20)
  })

  await test('settings: loadFrom 按三档展开并支持环境变量覆盖', async () => {
    const envKeys = [
      'QUICKFETCH_READ_CONCURRENCY',
      'QUICKFETCH_MACHINE_BATCH',
      'QUICKFETCH_COPY_CONCURRENCY',
      'QUICKFETCH_COPY_BATCH',
    ] as const
    const saved = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]))

    try {
      for (const k of envKeys) delete process.env[k]

      assert.deepEqual(
        loadFrom(
          normalizePreferences({
            performanceProfile: 'low',
            copyBatchSize: 5,
          }),
        ),
        {
          readConcurrency: 2,
          machineBatchSize: 1,
          copyConcurrency: 3,
          copyBatchSize: 5,
        },
      )
      assert.deepEqual(
        loadFrom(
          normalizePreferences({
            performanceProfile: 'standard',
            copyBatchSize: 10,
          }),
        ),
        {
          readConcurrency: 4,
          machineBatchSize: 2,
          copyConcurrency: 6,
          copyBatchSize: 10,
        },
      )
      assert.deepEqual(
        loadFrom(
          normalizePreferences({
            performanceProfile: 'high',
            copyBatchSize: 20,
          }),
        ),
        {
          readConcurrency: 6,
          machineBatchSize: 3,
          copyConcurrency: 10,
          copyBatchSize: 20,
        },
      )

      process.env.QUICKFETCH_READ_CONCURRENCY = '1'
      process.env.QUICKFETCH_COPY_BATCH = '12'
      assert.deepEqual(
        loadFrom(
          normalizePreferences({
            performanceProfile: 'high',
            copyBatchSize: 5,
          }),
        ),
        {
          readConcurrency: 1,
          machineBatchSize: 3,
          copyConcurrency: 10,
          copyBatchSize: 12,
        },
      )
    } finally {
      for (const k of envKeys) {
        if (saved[k] === undefined) delete process.env[k]
        else process.env[k] = saved[k]
      }
    }
  })
}

/* ---------------------------------------------------------------- 19. 任务生命周期 */

const lifecycleTests = async () => {
  await test('生命周期: 暂停阻塞检查点，恢复后继续', async () => {
    const lifecycle = createTaskLifecycle({ emit: () => {} })

    assert.equal(lifecycle.status, 'pending')
    assert.equal(lifecycle.begin(), true)
    assert.equal(lifecycle.status, 'running')
    assert.notEqual(lifecycle.startedAt, null)

    assert.equal(lifecycle.pause('network'), true)
    assert.equal(lifecycle.status, 'paused')
    assert.equal(lifecycle.pauseReason, 'network')

    let resumed = false
    const waiting = lifecycle.checkpoint().then(() => {
      resumed = true
    })

    await Promise.resolve()
    assert.equal(resumed, false)

    assert.equal(lifecycle.resume(), true)
    await waiting
    assert.equal(resumed, true)
    assert.equal(lifecycle.pauseReason, null)
  })

  await test('生命周期: 暂停中取消让检查点抛 AbortError', async () => {
    const lifecycle = createTaskLifecycle({
      emit: () => {},
      cancelMessage: '复制已取消',
    })

    lifecycle.begin()
    lifecycle.pause()

    const waiting = lifecycle.checkpoint()

    assert.equal(lifecycle.cancel(), true)
    assert.equal(lifecycle.status, 'canceled')
    assert.ok(lifecycle.signal.aborted)

    await assert.rejects(waiting, (error: Error) => {
      assert.equal(error.name, 'AbortError')
      assert.equal(error.message, '复制已取消')
      return true
    })

    assert.equal(lifecycle.pause(), false)
    assert.equal(lifecycle.finish('completed'), false)
  })

  await test('生命周期: 每轮重建终态 promise 与中断信号', async () => {
    const lifecycle = createTaskLifecycle({ emit: () => {} })

    lifecycle.begin()
    const first = lifecycle.waitSettled()
    lifecycle.finish('completed')
    lifecycle.settle()
    assert.equal(await first, true)

    // 终态后可以再开一轮（复制 retry）
    assert.equal(lifecycle.begin(), true)
    assert.equal(lifecycle.signal.aborted, false)

    let secondDone = false
    const second = lifecycle.waitSettled().then(() => {
      secondDone = true
    })

    await Promise.resolve()
    assert.equal(secondDone, false)

    lifecycle.finish('failed')
    lifecycle.settle()
    await second
    assert.equal(secondDone, true)
  })

  await test('生命周期: 进度节流与强制推送', async () => {
    let emits = 0
    const lifecycle = createTaskLifecycle({
      emit: () => {
        emits += 1
      },
      throttleMs: 60_000,
    })

    lifecycle.begin()
    lifecycle.touch()
    lifecycle.touch()
    assert.equal(emits, 1)

    lifecycle.touch(true)
    assert.equal(emits, 2)
  })

  await test('生命周期: 暂停时长在恢复与取消时累计', async () => {
    const lifecycle = createTaskLifecycle({ emit: () => {} })

    lifecycle.begin()
    lifecycle.pause()
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.ok(lifecycle.pausedMs() >= 20)

    lifecycle.resume()
    const afterResume = lifecycle.pausedMs()
    assert.ok(afterResume >= 20)

    lifecycle.pause()
    await new Promise((resolve) => setTimeout(resolve, 20))
    lifecycle.cancel()
    assert.ok(lifecycle.pausedMs() >= afterResume + 10)
  })
}

/* ---------------------------------------------------------------- 20. 结果归档 */

const archiveTests = async () => {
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
    createdAt = 1,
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
      branches: [{ machine: 'A', status: 'hit', matchedDirs: 1, images }],
      pauseReason: null,
      error: null,
      createdAt,
      startedAt: createdAt + 1,
      finishedAt: createdAt + 2,
      totalImages: images,
      preview: [],
      elapsedMs: 1,
    }) as unknown as ScanTask

  const setup = async (layout = 10) => {
    const root = await mkdtemp(join(tmpdir(), 'qf-archive-'))
    const dir = join(root, 'history')
    const live = new Map<
      string,
      { task: ScanTask; images: ReturnType<typeof image>[] }
    >()
    const archive = createTaskArchive({
      dir,
      live: {
        task: (id) => live.get(id)?.task ?? null,
        images: (id) => live.get(id)?.images ?? null,
      },
      limit: async () => layout,
    })

    return { dir, live, archive }
  }

  await test('归档: 正常终态只写一次', async () => {
    const { archive } = await setup()

    assert.equal(
      await archive.settle(task('done', 'completed'), [image(0)]),
      true,
    )
    assert.equal(
      await archive.settle(task('done', 'completed'), [image(0)]),
      false,
    )
    assert.equal((await archive.list()).length, 1)
  })

  await test('归档: 未终态不落盘', async () => {
    const { archive } = await setup()

    assert.equal(
      await archive.settle(task('running', 'running'), [image(0)]),
      false,
    )
    assert.equal((await archive.list()).length, 0)
  })

  await test('归档: 中断快照可被正常终态覆盖', async () => {
    const { archive } = await setup()

    assert.equal(
      await archive.settle(task('task', 'running'), [image(0)], {
        interrupted: true,
      }),
      true,
    )
    assert.equal((await archive.load('task'))?.status, 'interrupted')

    assert.equal(
      await archive.settle(task('task', 'completed'), [image(0)]),
      true,
    )
    assert.equal((await archive.load('task'))?.status, 'completed')
  })

  await test('归档: live 任务优先，结束后回落到记录', async () => {
    const { archive, live } = await setup()
    const snapshot = task('live', 'completed', 2)

    live.set('live', { task: snapshot, images: [image(0), image(1)] })

    assert.equal((await archive.load('live'))?.id, 'live')
    assert.equal((await archive.images('live')).length, 2)

    live.delete('live')
    await archive.settle(snapshot, [image(0), image(1)])

    assert.equal((await archive.load('live'))?.totalImages, 2)
    assert.equal((await archive.images('live')).length, 2)

    const page = await archive.imagePage('live', 1, 1)
    assert.equal(page.total, 2)
    assert.deepEqual(
      page.images.map((item) => item.name),
      ['x1.jpg'],
    )
  })

  await test('归档: 落盘后按保留条数裁剪', async () => {
    const { archive } = await setup(2)

    await archive.settle(task('old', 'completed', 1, 1), [image(0)])
    await archive.settle(task('mid', 'completed', 1, 2), [image(1)])
    await archive.settle(task('new', 'completed', 1, 3), [image(2)])

    const ids = (await archive.list()).map((item) => item.id)

    assert.deepEqual(ids, ['new', 'mid'])

    await archive.remove('new')
    assert.deepEqual(
      (await archive.list()).map((item) => item.id),
      ['mid'],
    )

    await archive.clear()
    assert.deepEqual(await archive.list(), [])
  })
}

/* ---------------------------------------------------------------- 21. 单机台进度核算与 ScanFs 接缝 */

const ledgerTests = async () => {
  await test('单机台账本: 均分权重、动态阶段与 ETA 永不倒退', async () => {
    const ledger = createScanLedger({
      machines: ['A01', 'A02'],
      leavesPerBranch: 2,
      concurrency: 4,
      batchTotal: 2,
    })

    const initial = ledger.snapshot(1000, 1000)
    assert.equal(initial.phase, 'probe')
    assert.equal(initial.percent, 0)
    assert.equal(initial.machinesPending, 2)
    assert.equal(initial.etaMs, null)

    // 第 1 台进入探测 + 叶子展开 + 1 个明细入队：phase 变为 collect
    ledger.machineProbed('A01')
    assert.equal(ledger.snapshot(2000, 1000).percent, 10) // (0.2 + 0) / 2 = 10%
    assert.equal(ledger.snapshot(2000, 1000).etaMs, 9000)

    ledger.leavesConcluded('A01', 1, 1)
    ledger.detailQueued('A01', 1)
    const collectingFirst = ledger.snapshot(3000, 1000)
    assert.equal(collectingFirst.phase, 'collect')
    assert.equal(collectingFirst.percent, 35) // (0.7 + 0) / 2 = 35%

    // 第 1 台读完唯一明细并结清：只拿满本台 50% 份额，不会提前吃掉第 2 台的 30% 明细权重
    ledger.detailConcluded('A01', { ok: true, hitImages: 3 })
    ledger.machineConcluded('A01')
    const afterFirst = ledger.snapshot(4000, 1000)
    assert.equal(afterFirst.percent, 50)
    assert.equal(afterFirst.machinesPending, 1)
    assert.equal(
      afterFirst.phase,
      'probe',
      '第 1 台明细收完后，第 2 台探测期间 phase 应回到 probe',
    )

    // 第 2 台入队 2 个明细时，百分比绝不倒退（从 50% 推向 85%）
    ledger.machineProbed('A02')
    ledger.leavesConcluded('A02', 2, 0)
    ledger.detailQueued('A02', 2)
    const queuedSecond = ledger.snapshot(5000, 1000)
    assert.ok(
      queuedSecond.percent >= afterFirst.percent,
      `第 2 台入队明细不得导致进度倒退: ${afterFirst.percent}% -> ${queuedSecond.percent}%`,
    )
    assert.equal(queuedSecond.phase, 'collect')

    ledger.detailConcluded('A02', { ok: true, hitImages: 0 })
    ledger.detailConcluded('A02', { ok: false })
    ledger.machineConcluded('A02')
    ledger.finish()

    const done = ledger.snapshot(6000, 1000)
    assert.equal(done.phase, 'done')
    assert.equal(done.percent, 100)
    assert.equal(done.etaMs, 0)
    assert.equal(done.dirsScanned, 2)
    assert.equal(done.dirsHit, 1)
    assert.equal(done.dirsSkipped, 2) // 1 叶子缺失 + 1 明细读取失败
    assert.equal(done.images, 3)
    assert.equal(done.machinesPending, 0)
  })

  await test('ScanTaskRunner + ScanFs: 多批次百分比单调递增且 stat 失败不阻塞收图', async () => {
    const { ScanTaskRunner } = await import('../src/main/services/scanner/task')
    const root = '/virtual/DC'
    const machines = Array.from({ length: 6 }, (_, idx) => `A0${idx + 1}`)

    const tree = new Map<string, { dirs: string[]; files: string[] }>()
    for (const m of machines) {
      tree.set(join(root, m, 'EL'), { dirs: ['20261104'], files: [] })
      tree.set(join(root, m, 'EL', '20261104'), { dirs: ['白班'], files: [] })
      tree.set(join(root, m, 'EL', '20261104', '白班'), {
        dirs: ['8', '9'],
        files: [],
      })
      tree.set(join(root, m, 'EL', '20261104', '白班', '8'), {
        dirs: ['NG'],
        files: [],
      })
      tree.set(join(root, m, 'EL', '20261104', '白班', '9'), {
        dirs: m === 'A01' ? [] : ['NG'],
        files: [],
      })
      tree.set(join(root, m, 'EL', '20261104', '白班', '8', 'NG'), {
        dirs: [],
        files: ['1.jpg'],
      })
      if (m !== 'A01') {
        tree.set(join(root, m, 'EL', '20261104', '白班', '9', 'NG'), {
          dirs: [],
          files: ['2.jpg'],
        })
      }
    }

    const fakeRead = async (path: string) => {
      const entry = tree.get(path)
      return entry
        ? {
            status: 'ok' as const,
            dirs: entry.dirs,
            files: entry.files,
            elapsedMs: 1,
          }
        : { status: 'missing' as const, dirs: [], files: [], elapsedMs: 1 }
    }

    const percents: number[] = []
    const runner = new ScanTaskRunner(
      {
        category: 'el',
        machines,
        date: '20261104',
        shift: '白班',
        slots: ['8', '9'],
        types: ['NG'],
      },
      {
        category: 'el',
        resolver: createElResolver(root, 'EL', fakeRead),
        load: { readConcurrency: 2, machineBatchSize: 1 },
        fs: {
          readDir: fakeRead,
          // 模拟一半文件 stat 缺失（超时兜底返回 {}），验证收图不中断
          statFile: async (path) =>
            path.endsWith('1.jpg') ? { size: 1024, mtimeMs: 100 } : {},
        },
      },
      (snap) => {
        percents.push(snap.progress.percent)
      },
    )

    runner.start()
    await runner.waitSettled()

    for (let idx = 1; idx < percents.length; idx += 1) {
      assert.ok(
        percents[idx] >= percents[idx - 1],
        `多批次扫描百分比必须单调不降: ${percents.join(' -> ')}`,
      )
    }

    const final = runner.snapshot()
    assert.equal(final.status, 'completed')
    assert.equal(final.progress.percent, 100)
    assert.equal(final.totalImages, 11) // A01 1 张 + A02..A06 各 2 张
    assert.equal(final.progress.dirsScanned, 11)
    assert.equal(final.progress.machinesPending, 0)
  })

  await test('ScanTaskRunner + ScanFs: 断网熔断自动暂停，恢复网络后 resume 完成扫描', async () => {
    const { ScanTaskRunner } = await import('../src/main/services/scanner/task')
    const root = '/virtual/DC'
    const machines = ['A01', 'A02', 'A03', 'A04', 'A05', 'A06']
    let networkOnline = false

    let resolvePaused: (() => void) | null = null
    const pausedPromise = new Promise<void>((resolve) => {
      resolvePaused = resolve
    })

    const fakeRead = async (path: string) => {
      if (!networkOnline) {
        return {
          status: 'unreachable' as const,
          code: 'ETIMEDOUT',
          dirs: [],
          files: [],
          elapsedMs: 5,
        }
      }

      const normalized = path.replaceAll('\\', '/')

      if (normalized.endsWith('/NG')) {
        return {
          status: 'ok' as const,
          dirs: [],
          files: ['ok.jpg'],
          elapsedMs: 1,
        }
      }
      if (normalized.endsWith('/8')) {
        return { status: 'ok' as const, dirs: ['NG'], files: [], elapsedMs: 1 }
      }
      if (normalized.endsWith('/白班')) {
        return { status: 'ok' as const, dirs: ['8'], files: [], elapsedMs: 1 }
      }
      if (normalized.endsWith('/20261104')) {
        return {
          status: 'ok' as const,
          dirs: ['白班'],
          files: [],
          elapsedMs: 1,
        }
      }
      return {
        status: 'ok' as const,
        dirs: ['20261104'],
        files: [],
        elapsedMs: 1,
      }
    }

    const runner = new ScanTaskRunner(
      {
        category: 'el',
        machines,
        date: '20261104',
        shift: '白班',
        slots: ['8'],
        types: ['NG'],
      },
      {
        category: 'el',
        resolver: createElResolver(root, 'EL', fakeRead),
        load: { readConcurrency: 2, machineBatchSize: 2 },
        fs: {
          readDir: fakeRead,
          statFile: async () => ({ size: 512, mtimeMs: 1 }),
        },
      },
      (snap) => {
        if (snap.status === 'paused' && snap.pauseReason === 'network') {
          resolvePaused?.()
        }
      },
    )

    runner.start()
    await pausedPromise

    const pausedSnap = runner.snapshot()
    assert.equal(pausedSnap.status, 'paused')
    assert.equal(pausedSnap.pauseReason, 'network')
    assert.ok(pausedSnap.progress.dirsUnreachable > 0)

    // 恢复网络并继续扫描，剩余批次正常收图结束
    networkOnline = true
    runner.resume()
    await runner.waitSettled()

    const final = runner.snapshot()
    assert.equal(final.status, 'completed')
    assert.ok(final.totalImages > 0, '恢复网络后剩余机台应正常产出图片')
  })
}

/* ---------------------------------------------------------------- 22. IPC 通道描述表 */

const ipcContractTests = async () => {
  await test('IPC: 通道唯一且格式一致', async () => {
    const invokes = Object.values(IPC_INVOKE)
    const events = Object.values(IPC_EVENTS)
    const sends = Object.values(IPC_SEND)
    const all = [...invokes, ...events, ...sends]

    assert.equal(new Set(all).size, all.length, '通道不能重复')
    assert.ok(invokes.length > 0)

    for (const channel of all) {
      assert.match(channel, /^[a-z-]+:[a-z-]+$/, `通道格式不对: ${channel}`)
    }
  })

  await test('IPC: main 注册与描述表一一对应', async () => {
    const dir = join(process.cwd(), 'src/main/ipc')
    const registered = new Set<string>()

    for (const name of await readdir(dir)) {
      if (!name.endsWith('.ipc.ts')) continue

      const source = await readFile(join(dir, name), 'utf-8')

      for (const match of source.matchAll(/handle\(\s*'([A-Za-z]+)'/g)) {
        registered.add(match[1])
      }
    }

    // 漏注册、多注册或把通道字符串当方法名都会在这里失败
    assert.deepEqual(
      [...registered].sort(),
      Object.keys(IPC_INVOKE).sort(),
      'main 的 handle() 方法与 IPC_INVOKE 不一致',
    )
  })
}

/* ---------------------------------------------------------------- 23. 扫描范围 */

const scanScopeTests = async () => {
  const dayClock = () => new Date(2026, 10, 4, 10, 15, 0) // 2026-11-04 10:15 白班 -> ['8','9','10']

  const makeSettings = () => {
    const settings = defaultSettings()

    settings.categories.el.entryRoot = '\\\\10.0.0.1\\DC'
    settings.categories.el.machines = [
      { plant: 'east', name: 'A01' },
      { plant: 'east', name: 'A-LXJC-01' },
      { plant: 'west', name: 'B02' },
    ]
    settings.categories.el.typeCatalog = ['NG_脏污_D']

    settings.categories.lxt.entryRoot = '\\\\10.0.0.1\\lxt'
    settings.categories.lxt.machines = [
      {
        plant: '东区',
        name: '7A',
        key: '东区/7A',
        host: '\\\\10.0.0.11',
        share: 'SaveImages',
        stale: false,
      },
      {
        plant: '东区',
        name: 'LX2',
        key: '东区/LX2',
        host: '\\\\10.0.0.12',
        share: null,
        stale: false,
      },
      {
        plant: '东区',
        name: '7B',
        key: '东区/7B',
        host: '\\\\10.0.0.13',
        share: null,
        stale: true,
      },
      {
        plant: '西区',
        name: '8A',
        key: '西区/8A',
        host: '\\\\10.0.0.14',
        share: 'el',
        stale: false,
      },
    ]
    settings.categories.lxt.typeCatalog = ['NG']

    settings.categories.pl.entryRoot = '\\\\10.0.0.1\\pl'
    settings.categories.pl.machines = [
      {
        plant: '东区',
        name: '6B',
        key: '东区/6B',
        host: '\\\\10.0.0.21',
        share: 'pl-6b',
        stale: false,
      },
    ]
    settings.categories.pl.typeCatalog = ['脏污', '划伤']

    settings.categories.aoi.entryRoot = '\\\\10.0.0.1\\aoi'
    settings.categories.aoi.machines = [
      {
        plant: '东区',
        name: '1A正检',
        key: '东区/1A正检',
        host: '\\\\10.0.0.31',
        share: null,
        stale: false,
      },
      {
        plant: '东区',
        name: '1A背检',
        key: '东区/1A背检',
        host: '\\\\10.0.0.32',
        share: null,
        stale: false,
      },
      {
        plant: '东区',
        name: 'LX1正检',
        key: '东区/LX1正检',
        host: '\\\\10.0.0.33',
        share: null,
        stale: false,
      },
    ]
    settings.categories.aoi.typeCatalog = ['色差']

    return settings
  }

  const historyItem = (
    category: ScanCategory,
    params: Partial<ScanTaskParams> & { machines: string[] },
  ): ScanHistoryItem => ({
    id: 'h1',
    status: 'completed',
    category,
    params: {
      category,
      date: '20261103',
      shift: '夜班',
      slots: ['20', '21'],
      types: ['NG'],
      ...params,
    },
    totalImages: 3,
    hitMachines: 1,
    machineCount: params.machines.length,
    elapsedMs: 1000,
    createdAt: 1,
    finishedAt: 2,
    diagnosed: true,
    restorable: true,
  })

  await test('Scan Scope: 四类默认播种（日期/班次/补零时段/等级/排除 LX 机台）', async () => {
    const settings = makeSettings()

    const el = createScanScope('el', { now: dayClock })
    el.reconcile(settings)
    assert.equal(el.getState().date, '20261104')
    assert.equal(el.getState().shift, '白班')
    assert.deepEqual(el.getState().slots, ['8', '9', '10'])
    assert.equal(el.getState().plant, 'east')
    assert.deepEqual(
      el.getState().selectedMachines,
      ['A01'],
      '默认选中应排除 LX 机台并保持纯机台名',
    )

    const pl = createScanScope('pl', { now: dayClock })
    pl.reconcile(settings)
    assert.deepEqual(
      pl.getState().slots,
      ['08', '09', '10'],
      '利珀时段必须补零为两位',
    )
    assert.deepEqual(pl.getState().levels, ['A', 'B', 'C'])
    assert.deepEqual(
      pl.getState().selectedMachines,
      [],
      '利珀PL 默认不选中任何机台',
    )

    // 分组父节点勾选排除 LX，取消勾选清空含 LX
    el.setSelectedMachines(['A01', 'A-LXJC-01'])
    el.toggleMachineGroup('east', settings)
    assert.deepEqual(
      el.getState().selectedMachines,
      [],
      '取消勾选厂区必须一并清除已勾选的 LX 机台',
    )
    el.toggleMachineGroup('east', settings)
    assert.deepEqual(
      el.getState().selectedMachines,
      ['A01'],
      '勾选厂区只选中非 LX 机台',
    )

    const aoi = createScanScope('aoi', { now: dayClock })
    aoi.reconcile(settings)
    assert.deepEqual(aoi.getState().slots, [])
    assert.equal(aoi.getState().plant, '东区')
    assert.deepEqual(
      aoi.getState().selectedMachines,
      ['东区/1A背检', '东区/1A正检'],
      'AOI 默认选中首厂区全部非 LX 机台（含正检与背检）',
    )
  })

  await test('Scan Scope: 用户切班次重播时段，跨班次恢复历史绝不清空时段或漂移指纹', async () => {
    const settings = makeSettings()
    const lxt = createScanScope('lxt', { now: dayClock })
    lxt.reconcile(settings)

    // 白班期间用户手动切到夜班 -> 非当前班次清空时段
    lxt.changeShift('夜班')
    assert.equal(lxt.getState().shift, '夜班')
    assert.deepEqual(lxt.getState().slots, [])

    // 切回白班 -> 重新带出当前白班已过时段
    lxt.changeShift('白班')
    assert.deepEqual(lxt.getState().slots, ['8', '9', '10'])

    // 在白班时刻恢复一条夜班历史记录（含 20, 21 时段与西区机台）
    lxt.restore(
      historyItem('lxt', {
        machines: ['西区/8A'],
        shift: '夜班',
        slots: ['20', '21'],
        types: ['NG'],
      }),
      settings,
    )
    const baseline = lxt.project(settings).filterSignature

    // 模拟组件重渲染 / 配置再次 reconcile：不得覆写夜班时段，指纹保持稳定
    lxt.reconcile(settings)
    const afterReconcile = lxt.project(settings)

    assert.equal(lxt.getState().shift, '夜班')
    assert.deepEqual(
      lxt.getState().slots,
      ['20', '21'],
      '跨班次恢复历史后时段不得被清空',
    )
    assert.equal(afterReconcile.ready, true)
    assert.equal(
      decideSignatureChange(
        baseline,
        afterReconcile.filterSignature,
        'completed',
      ),
      'ignore',
      '恢复历史后的 reconcile 不得触发结果重置',
    )
  })

  await test('Scan Scope: TreeSelect 跨厂区自动切换、AOI 同厂区正背检自由混选并排除 LX', async () => {
    const settings = makeSettings()
    const aoi = createScanScope('aoi', { now: dayClock })
    aoi.reconcile(settings)
    assert.deepEqual(aoi.getState().selectedMachines, [
      '东区/1A背检',
      '东区/1A正检',
    ])

    // 取消勾选正检分组 -> 仅清除正检，保留同厂区背检
    aoi.toggleMachineGroup('东区', settings, 'front')
    assert.deepEqual(aoi.getState().selectedMachines, ['东区/1A背检'])

    // 再次勾选正检分组 -> 合并恢复正检，同时保留背检
    aoi.toggleMachineGroup('东区', settings, 'front')
    assert.deepEqual(aoi.getState().selectedMachines, [
      '东区/1A背检',
      '东区/1A正检',
    ])

    // 手动勾选 LX 后再取消勾选东区厂区节点 -> 连同 LX 一起清空
    aoi.setSelectedMachines(['东区/1A背检', '东区/1A正检', '东区/LX1正检'])
    assert.deepEqual(aoi.getState().selectedMachines, [
      '东区/1A背检',
      '东区/1A正检',
      '东区/LX1正检',
    ])
    aoi.toggleMachineGroup('东区', settings)
    assert.deepEqual(aoi.getState().selectedMachines, [])

    // 再次勾选东区厂区节点 -> 全选东区全部非 LX（含正检与背检）
    aoi.toggleMachineGroup('东区', settings)
    assert.deepEqual(aoi.getState().selectedMachines, [
      '东区/1A背检',
      '东区/1A正检',
    ])

    const lxt = createScanScope('lxt', { now: dayClock })
    lxt.reconcile(settings)
    assert.deepEqual(lxt.getState().selectedMachines, ['东区/7A'])

    // 勾选西区父节点 -> 自动切换到西区并选中非 LX 机台
    lxt.toggleMachineGroup('西区', settings)
    assert.equal(lxt.getState().plant, '西区')
    assert.deepEqual(lxt.getState().selectedMachines, ['西区/8A'])

    // 跨厂区单选东区机台 -> 自动切换回东区并清空原西区已选项
    lxt.setSelectedMachines(['西区/8A', '东区/7A'])
    assert.equal(lxt.getState().plant, '东区')
    assert.deepEqual(lxt.getState().selectedMachines, ['东区/7A'])
  })

  await test('Scan Scope: TreeSelect 班次/时段跨班次自动切换、自然排序与分组勾选', async () => {
    const settings = makeSettings()
    const el = createScanScope('el', { now: dayClock })
    el.reconcile(settings)
    assert.equal(el.getState().shift, '白班')
    assert.deepEqual(el.getState().slots, ['8', '9', '10'])

    // 跨班次单选夜班时段 -> 自动切换到夜班并清空原白班时段
    el.setSlots(['8', '9', '10', '2'])
    assert.equal(el.getState().shift, '夜班')
    assert.deepEqual(el.getState().slots, ['2'])

    // 夜班内无序勾选 -> 按夜班自然顺序（20~23, 0~7）排列
    el.setSlots(['2', '21', '0', '20'])
    assert.equal(el.getState().shift, '夜班')
    assert.deepEqual(el.getState().slots, ['20', '21', '0', '2'])

    // 勾选白班父节点 -> 自动切回白班并全选 12 个时段；再次点击清空
    el.toggleShiftGroup('白班')
    assert.equal(el.getState().shift, '白班')
    assert.equal(el.getState().slots.length, 12)
    assert.equal(el.getState().slots[0], '8')
    assert.equal(el.getState().slots[11], '19')

    el.toggleShiftGroup('白班')
    assert.equal(el.getState().shift, '白班')
    assert.deepEqual(el.getState().slots, [])

    // 空状态直接勾选夜班补零时段（利珀PL）
    const pl = createScanScope('pl', { now: dayClock })
    pl.reconcile(settings)
    pl.setSlots([])
    pl.setSlots(['01', '22'])
    assert.equal(pl.getState().shift, '夜班')
    assert.deepEqual(pl.getState().slots, ['22', '01'])
  })

  await test('Scan Scope: 历史回填、过期机台/类型裁剪、持久化与摘要派生', async () => {
    const settings = makeSettings()
    const sharedMap = new Map<string, string>()
    const storage = {
      getItem: (name: string) => sharedMap.get(name) ?? null,
      setItem: (name: string, value: string) => {
        sharedMap.set(name, value)
      },
      removeItem: (name: string) => {
        sharedMap.delete(name)
      },
    }

    // EL 按首台机台推断厂区
    const el = createScanScope('el', { now: dayClock, storage })
    el.restore(
      historyItem('el', {
        machines: ['B02'],
        types: ['NG_脏污_D', '已删类型'],
      }),
      settings,
    )
    assert.equal(el.getState().plant, 'west')
    assert.deepEqual(el.getState().selectedMachines, ['B02'])
    assert.deepEqual(el.getState().types, ['NG_脏污_D'])

    // 同一 storage 下重建实例可恢复已记住的勾选类型，且在 settings=null 时不误清空
    const elReloaded = createScanScope('el', { now: dayClock, storage })
    elReloaded.reconcile(null)
    assert.deepEqual(
      elReloaded.getState().types,
      ['NG_脏污_D'],
      '配置尚未异步加载完成前不能把持久化类型裁空',
    )

    // AOI 图片类型进入参数、指纹与摘要条；恢复历史保留正背检混选并清空时段
    const aoi = createScanScope('aoi', { now: dayClock })
    aoi.restore(
      historyItem('aoi', {
        machines: ['东区/1A正检', '东区/1A背检'],
        aoiImageKind: 'partial',
        slots: ['20'],
        types: ['色差'],
      }),
      settings,
    )
    const partialView = aoi.project(settings)
    assert.deepEqual(aoi.getState().selectedMachines, [
      '东区/1A正检',
      '东区/1A背检',
    ])
    assert.deepEqual(partialView.params.slots, [])
    assert.equal(partialView.params.aoiImageKind, 'partial')
    assert.ok(partialView.summarySegments.includes('SaveSmallImages'))

    aoi.setImageKind('whole')
    assert.notEqual(
      aoi.project(settings).filterSignature,
      partialView.filterSignature,
      '切换整体/局部必须改变范围指纹',
    )

    // 利珀等级缺失与空类型清单提示
    const pl = createScanScope('pl', { now: dayClock })
    settings.categories.pl.typeCatalog = []
    pl.reconcile(settings)
    pl.setLevels([])
    const plView = pl.project(settings)
    assert.equal(plView.ready, false)
    assert.ok(plView.missing.includes('等级'))
    assert.ok(plView.missing.includes('类型（点「编辑」添加）'))
  })
}

/* ---------------------------------------------------------------- 24. 设置持久化内核 */

const settingsStoreTests = async () => {
  interface Shape {
    version: number
    count: number
  }

  const make = async (initial?: string) => {
    const dir = await mkdtemp(join(tmpdir(), 'qf-settings-store-'))
    const file = join(dir, 'settings.json')

    if (initial !== undefined) await writeFile(file, initial, 'utf-8')

    const store = createSettingsStore<Shape>({
      file,
      fallback: () => ({ version: 1, count: 0 }),
      isSupported: (value) =>
        typeof value === 'object' &&
        value !== null &&
        (value as Shape).version === 1,
      normalize: (raw) => ({
        version: 1,
        count: Number(raw.count ?? 0),
      }),
      serialize: (value) => value,
    })

    return { dir, file, store }
  }

  await test('设置内核: 缺失回落、update 落盘', async () => {
    const { store } = await make()

    assert.deepEqual(await store.read(), { version: 1, count: 0 })

    const next = await store.update((current) => ({
      ...current,
      count: current.count + 2,
    }))

    assert.equal(next.count, 2)
    assert.equal((await store.read()).count, 2)
  })

  await test('设置内核: 损坏 JSON 留档并回落', async () => {
    const { dir, store } = await make('{ not json')

    assert.deepEqual(await store.read(), { version: 1, count: 0 })

    const names = await readdir(dir)
    assert.ok(
      names.some((name) => name.startsWith('settings.json.corrupt-')),
      '损坏文件应留档',
    )
  })

  await test('设置内核: 不支持的版本同样留档', async () => {
    const { store } = await make(JSON.stringify({ version: 99, count: 7 }))

    assert.deepEqual(await store.read(), { version: 1, count: 0 })
  })

  await test('设置内核: 并发 update 串行，不丢写', async () => {
    const { store } = await make()

    await Promise.all([
      store.update(async (current) => {
        await new Promise((resolve) => setTimeout(resolve, 10))
        return { ...current, count: current.count + 1 }
      }),
      store.update((current) => ({ ...current, count: current.count + 1 })),
      store.update((current) => ({ ...current, count: current.count + 1 })),
    ])

    assert.equal((await store.read()).count, 3)
  })

  await test('设置内核: flush 等到排队的写入完成', async () => {
    const { store } = await make()

    const pending = store.update(async (current) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return { ...current, count: 1 }
    })

    await store.flush()
    assert.equal((await store.read()).count, 1)

    await pending
  })

  await test('设置内核: 清理残留 tmp 但不碰其它文件', async () => {
    const { dir, file, store } = await make(
      JSON.stringify({ version: 1, count: 0 }),
    )
    const tmp = `${file}.123.tmp`

    await writeFile(tmp, 'stale', 'utf-8')
    await writeFile(join(dir, 'keep.txt'), 'keep', 'utf-8')

    await store.cleanupTemp()

    assert.equal(existsSync(tmp), false)
    assert.equal(existsSync(join(dir, 'keep.txt')), true)
    assert.equal(existsSync(file), true)
  })

  await test('设置内核: subscribe 仅在实际落盘后触发，观察者异常不影响已落盘结果', async () => {
    const { store } = await make()
    const observed: Array<[number, number, number]> = []

    const unsubscribe = store.subscribe(async (prev, next) => {
      const onDisk = await store.read()
      observed.push([prev.count, next.count, onDisk.count])
    })

    // 返回原引用不写盘、不通知观察者
    await store.update((current) => current)
    assert.equal(observed.length, 0)

    await store.update((current) => ({ ...current, count: 5 }))
    assert.deepEqual(observed, [[0, 5, 5]])

    // 观察者抛错时已落盘的写入依然成功返回，不会误导调用方回滚界面
    store.subscribe(() => {
      throw new Error('observer boom')
    })
    const saved = await store.update((current) => ({ ...current, count: 9 }))
    assert.equal(saved.count, 9)
    assert.deepEqual(observed, [
      [0, 5, 5],
      [5, 9, 9],
    ])

    unsubscribe()
    await store.update((current) => ({ ...current, count: 12 }))
    assert.equal(observed.length, 2, '取消订阅后不再收到通知')
  })

  await test('渲染端设置 Store: 水合去重、切页短路与交错乐观提交/回滚保护', async () => {
    let readCalls = 0
    let pendingPrefReject: ((error: Error) => void) | null = null
    let pendingCatalogResolve: ((saved: AppSettings) => void) | null = null

    const serverState = defaultSettings()

    const useStore = createRendererSettingsStore({
      readSettings: async () => {
        readCalls += 1
        await new Promise((resolve) => setTimeout(resolve, 10))
        return structuredClone(serverState)
      },
      setupEntryRoot: async () => ({
        settings: structuredClone(serverState),
        added: 0,
        removed: 0,
        relocated: 0,
      }),
      refreshEntryMachines: async () => ({
        settings: structuredClone(serverState),
        added: 0,
        removed: 0,
        relocated: 0,
      }),
      reprobeShares: async () => structuredClone(serverState),
      setHistoryLimit: async (limit) => {
        if (limit > 900) throw new Error('超出范围')
        serverState.historyLimit = limit
        return structuredClone(serverState)
      },
      savePreferences: (patch) => {
        if (patch.scale === 'lg') {
          return new Promise<AppSettings>((_resolve, reject) => {
            pendingPrefReject = reject
          })
        }
        serverState.preferences = { ...serverState.preferences, ...patch }
        return Promise.resolve(structuredClone(serverState))
      },
      setTypeCatalog: (category, types) =>
        new Promise<AppSettings>((resolve) => {
          serverState.categories[category].typeCatalog = [...types]
          pendingCatalogResolve = () => resolve(structuredClone(serverState))
        }),
    })

    // 1) 首屏多组件并发 load() 合并为 1 次 IPC；水合完成后切页再调 load() 零 IPC 短路
    await Promise.all([
      useStore.getState().load(),
      useStore.getState().load(),
      useStore.getState().load(),
    ])
    assert.equal(readCalls, 1, '并发水合应合并为单次 readSettings')
    assert.equal(useStore.getState().loading, false)

    await useStore.getState().load()
    assert.equal(readCalls, 1, '已水合后切页不得重复读盘')

    await useStore.getState().load({ force: true })
    assert.equal(readCalls, 2, 'force=true 允许显式强刷')

    // 2) 交错乐观修改：第一笔改 appearance='dark' + scale='lg'（在途），第二笔改 appearance='light'（先完成）
    //    随后第一笔失败回滚：只回滚仍等于补丁值的 scale，绝不把已被用户改成 light 的 appearance 倒退回 system
    const firstSave = useStore
      .getState()
      .savePreferences({ appearance: 'dark', scale: 'lg' })
    assert.equal(useStore.getState().settings?.preferences.appearance, 'dark')
    assert.equal(useStore.getState().settings?.preferences.scale, 'lg')

    await useStore.getState().savePreferences({ appearance: 'light' })
    assert.equal(useStore.getState().settings?.preferences.appearance, 'light')

    pendingPrefReject?.(new Error('模拟写盘失败'))
    await firstSave

    assert.equal(
      useStore.getState().settings?.preferences.appearance,
      'light',
      '已被新操作覆盖的字段不得被旧请求回滚',
    )
    assert.equal(
      useStore.getState().settings?.preferences.scale,
      serverState.preferences.scale,
      '未被覆盖的失败字段应回滚至修改前的值',
    )

    // 3) saveHistoryLimit 乐观更新与失败回滚
    const beforeLimit = useStore.getState().settings?.historyLimit
    await useStore.getState().saveHistoryLimit(999)
    assert.equal(useStore.getState().settings?.historyLimit, beforeLimit)
    assert.match(useStore.getState().error ?? '', /超出范围/)

    // 4) addType 在途期间并发修改偏好，setTypeCatalog 返回时只提交该类清单而不覆盖新偏好
    const catalogPromise = useStore.getState().addType('el', 'NG_断栅')
    assert.deepEqual(useStore.getState().settings?.categories.el.typeCatalog, [
      'NG_断栅',
    ])
    await useStore.getState().savePreferences({ copyBatchSize: 15 })
    pendingCatalogResolve?.(serverState)
    await catalogPromise

    assert.equal(
      useStore.getState().settings?.preferences.copyBatchSize,
      15,
      '类型清单保存返回不得覆盖并发更新的其它配置分片',
    )
    assert.deepEqual(useStore.getState().settings?.categories.el.typeCatalog, [
      'NG_断栅',
    ])
  })
}

/* ---------------------------------------------------------------- 25. 扫描展示模型 */

const scanReadModelTests = async () => {
  const base = (): ScanTask =>
    ({
      id: 't1',
      status: 'running',
      params: {
        category: 'el',
        machines: ['A', 'B', 'C', 'D', 'E', 'F'],
        date: '20261104',
        shift: '夜班',
        slots: ['8'],
        types: ['NG'],
      },
      progress: {
        phase: 'probe',
        percent: 60,
        dirsScanned: 9,
        dirsHit: 2,
        dirsSkipped: 3,
        dirsUnreachable: 3,
        images: 5,
        currentPath: 'A/EL',
        detailsPending: 0,
        concurrency: 4,
        batchIndex: 1,
        batchTotal: 2,
        detailTotal: 0,
        detailDone: 0,
        machinesPending: 2,
        etaMs: 65_000,
      },
      branches: [
        { machine: 'A', status: 'hit', matchedDirs: 2, images: 5 },
        {
          machine: 'B',
          status: 'empty',
          matchedDirs: 0,
          images: 0,
          brokenAt: '类型',
        },
        {
          machine: 'C',
          status: 'missing',
          matchedDirs: 0,
          images: 0,
          missingName: '20261104',
        },
        {
          machine: 'D',
          status: 'unreachable',
          matchedDirs: 0,
          images: 0,
          unreachableReason: 'network',
        },
        {
          machine: 'E',
          status: 'unreachable',
          matchedDirs: 0,
          images: 0,
          unreachableReason: 'auth',
        },
        {
          machine: 'F',
          status: 'unreachable',
          matchedDirs: 0,
          images: 0,
          unreachableReason: 'denied',
        },
      ],
      pauseReason: null,
      error: null,
      createdAt: 1,
      startedAt: 2,
      finishedAt: null,
      totalImages: 5,
      preview: [],
      elapsedMs: 1000,
    }) as unknown as ScanTask

  await test('展示模型: 统计、分组与每行摘要', async () => {
    const view = deriveScanTaskView(base())

    assert.equal(view.etaText, formatEta(65_000))
    assert.equal(view.machinesPending, 2)
    assert.equal(view.phaseDescription, '探测目录')
    assert.equal(view.rows.length, 6)

    const [hit, , missing, network, auth, denied] = view.rows

    assert.equal(hit.tone, 'success')
    assert.equal(hit.statusText, '2 个目录')
    assert.equal(hit.imagesText, '5 张')

    assert.equal(missing.tone, 'warn')
    assert.equal(missing.kind, null)
    assert.equal(missing.statusText, '20261104 目录不存在')

    assert.equal(network.tone, 'danger')
    assert.equal(network.kind, 'network')
    assert.equal(network.statusText, '网络不通')
    assert.equal(network.imagesText, '—')

    assert.equal(auth.kind, 'auth')
    assert.equal(auth.tone, 'warn')
    assert.equal(denied.kind, 'denied')
  })

  await test('展示模型: 空任务与终态文案', async () => {
    const empty = deriveScanTaskView(null)

    assert.deepEqual(empty.rows, [])
    assert.equal(empty.phaseDescription, '尚未开始扫描')
    assert.equal(empty.etaText, null)
    assert.equal(elapsedLabel(null), '—')

    const done = deriveScanTaskView({
      ...base(),
      status: 'completed',
      progress: { ...base().progress, phase: 'done', percent: 100 },
    })

    assert.equal(done.phaseDescription, '已完成')
    assert.equal(done.etaText, null)

    const interrupted = deriveScanTaskView({
      ...base(),
      status: 'interrupted',
    })

    assert.equal(
      interrupted.phaseDescription,
      '上次退出时保存，可按原参数重新扫描',
    )
  })
}

const excelPipelineTests = async () => {
  const doubleHeaderSheet = (): ExcelSheet => ({
    name: 'S1',
    data: [
      [
        'RunID',
        'WaferID',
        '线别',
        '不良项',
        '制绒',
        '',
        '碱抛',
        '',
        '丝网印刷',
        '',
      ],
      [
        '',
        '',
        '',
        '',
        '进站时间',
        '设备ID',
        '进站时间',
        '设备ID',
        '进站时间',
        '设备',
      ],
      ['R1', 'W1', 'L1', 'D1', 't1', 'EQ_B', 't2', 'JP_1', 't3', 'YS_1'],
      ['R2', 'W2', 'L2', 'D1', 't1', 'EQ_A', 't2', '', 't3', 'YS_1'],
      ['R3', 'W3', 'L1', 'D2', 't1', 'EQ_A', 't2', 'JP_2', 't3', 'YS_2'],
      ['', '', '', '', '', '', '', '', '', ''],
    ],
    rowCount: 6,
    colCount: 10,
  })

  const singleHeaderSheet = (): ExcelSheet => ({
    name: 'Single',
    data: [
      [
        'WaferID',
        '线别',
        '等级',
        '不良项',
        '制绒进站时间',
        '制绒设备ID',
        '丝网印刷进站时间',
        '丝网印刷设备',
      ],
      ['W1', 'B01', 'A', '顶齿印', 't1', 'ZR_2', 't2', 'YS_1'],
      ['W2', 'B02', 'A', '顶齿印', 't1', '', 't2', 'YS_1'],
      ['W3', 'B01', 'A', '划伤', 't1', 'ZR_1', 't2', 'YS_2'],
    ],
    rowCount: 4,
    colCount: 8,
  })

  const excelFile = (sheets: ExcelSheet[]): ExcelFile =>
    ({
      id: 'f1',
      name: 'x.xlsx',
      size: '1 KB',
      uploadTime: '',
      status: 'completed',
      sheets,
    }) as unknown as ExcelFile

  await test('excel: 双行与单行表头自动识别、保留全部工序且跳过全空行', async () => {
    const dbl = parseSheet(doubleHeaderSheet())
    assert.equal(dbl.headerMode, 'double')
    assert.deepEqual([...dbl.lines], ['L1', 'L2'])
    assert.deepEqual([...dbl.defects], ['D1', 'D2'])
    assert.deepEqual(
      dbl.processes.map((p) => p.name),
      ['制绒', '碱抛', '丝网印刷'],
    )
    assert.equal(dbl.rows.length, 3)
    assert.deepEqual(dbl.rows[0].devices, ['EQ_B', 'JP_1', 'YS_1'])
    assert.deepEqual(dbl.rows[1].devices, ['EQ_A', '', 'YS_1'])

    const sgl = parseSheet(singleHeaderSheet())
    assert.equal(sgl.headerMode, 'single')
    assert.deepEqual([...sgl.lines], ['B01', 'B02'])
    assert.deepEqual([...sgl.defects], ['顶齿印', '划伤'])
    assert.deepEqual(
      sgl.processes.map((p) => p.name),
      ['制绒', '丝网印刷'],
    )
    assert.equal(sgl.rows.length, 3)
    assert.deepEqual(sgl.rows[1].devices, ['', 'YS_1'])

    const small = parseSheet({ ...doubleHeaderSheet(), rowCount: 2 })
    assert.equal(small.processes.length, 0)
    assert.equal(small.lines.size, 0)
  })

  await test('excel: 纯函数组合过滤满足交换律', async () => {
    const parsed = parseSheet(doubleHeaderSheet())
    const lineThenDefect = filterRows(
      filterRows(parsed.rows, { selectedLines: ['L1'] }),
      { selectedDefects: ['D2'] },
    )
    const defectThenLine = filterRows(
      filterRows(parsed.rows, { selectedDefects: ['D2'] }),
      { selectedLines: ['L1'] },
    )
    const combined = filterRows(parsed.rows, {
      selectedLines: ['L1'],
      selectedDefects: ['D2'],
    })

    assert.deepEqual(lineThenDefect, defectThenLine)
    assert.deepEqual(lineThenDefect, combined)
    assert.equal(combined.length, 1)
    assert.equal(combined[0].waferId, 'W3')
  })

  await test('excel: 工序统计块排序、(空白) 规则与垂直/水平排列', async () => {
    const parsed = parseSheet(doubleHeaderSheet())
    const blocks = buildProcessStatBlocks(parsed.processes, parsed.rows)

    assert.equal(blocks.length, 3)
    // 制绒无空白：不生成 (空白) 行，机台按字母升序
    assert.deepEqual(blocks[0], {
      processName: '制绒',
      items: [
        { device: 'EQ_A', count: 2 },
        { device: 'EQ_B', count: 1 },
      ],
      total: 3,
    })
    // 碱抛有 1 条空白：(空白) 固定在普通机台之后、总计之前
    assert.deepEqual(blocks[1], {
      processName: '碱抛',
      items: [
        { device: 'JP_1', count: 1 },
        { device: 'JP_2', count: 1 },
        { device: '(空白)', count: 1 },
      ],
      total: 3,
    })

    // 垂直排列（每列 2 个）：列 0 = 制绒 + 空行 + 碱抛；列 1 = 丝网印刷
    const vertical = layoutBlocksToMatrix(blocks, {
      direction: 'vertical',
      groupSize: 2,
    })
    assert.equal(vertical[0].length, 5)
    assert.deepEqual(vertical[0], ['制绒', '数量', '', '丝网印刷', '数量'])
    assert.deepEqual(vertical[3], ['总计', 3, '', '总计', 3])
    assert.deepEqual(vertical[4], ['', '', '', '', ''])
    assert.deepEqual(vertical[5], ['碱抛', '数量', '', '', ''])
    assert.deepEqual(vertical[9], ['总计', 3, '', '', ''])

    // 水平排列（每行 2 个）：行优先分列 + 列内紧排
    // 列 0 = 制绒(0..3) + 空1行(4) + 丝网印刷(5..8)；列 1 = 碱抛(0..4)
    const horizontal = layoutBlocksToMatrix(blocks, {
      direction: 'horizontal',
      groupSize: 2,
    })
    assert.equal(horizontal[0].length, 5)
    assert.deepEqual(horizontal[0], ['制绒', '数量', '', '碱抛', '数量'])
    assert.deepEqual(horizontal[3], ['总计', 3, '', '(空白)', 1])
    assert.deepEqual(horizontal[4], ['', '', '', '总计', 3])
    assert.deepEqual(horizontal[5], ['丝网印刷', '数量', '', '', ''])
    assert.deepEqual(horizontal[8], ['总计', 3, '', '', ''])

    assert.deepEqual(generateSheetData([], 'S1'), {
      name: 'S1',
      data: [],
      rowCount: 0,
      colCount: 0,
    })
  })

  await test('excel: 首次加载全选、清空任一维度返回空结果与空值行保留', async () => {
    const none = buildPreview({
      file: null,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
    })

    assert.deepEqual(none.sheet, {
      name: '',
      data: [],
      rowCount: 0,
      colCount: 0,
    })

    const first = buildPreview({
      file: excelFile([doubleHeaderSheet()]),
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
    })

    assert.deepEqual(first.nextSelectedLines, ['L1', 'L2'])
    assert.deepEqual(first.nextSelectedDefects, ['D1', 'D2'])
    assert.deepEqual(first.allLines, new Set(['L1', 'L2']))
    // 默认垂直每列 3 个：3 个工序全在一列
    assert.equal(first.sheet.colCount, 2)
    assert.deepEqual(first.sheet.data[0], ['制绒', '数量'])

    const clearedBoth = buildPreview({
      file: excelFile([doubleHeaderSheet()]),
      lines: new Set(['L1', 'L2']),
      defects: new Set(['D1', 'D2']),
      selectedLines: [],
      selectedDefects: [],
    })

    assert.equal(clearedBoth.nextSelectedLines, undefined)
    assert.equal(clearedBoth.nextSelectedDefects, undefined)
    assert.equal(clearedBoth.hasProcessStructure, true)
    assert.equal(clearedBoth.sheet.data.length, 0)

    const clearedLinesOnly = buildPreview({
      file: excelFile([doubleHeaderSheet()]),
      lines: new Set(['L1', 'L2']),
      defects: new Set(['D1', 'D2']),
      selectedLines: [],
      selectedDefects: ['D1'],
    })
    assert.equal(clearedLinesOnly.hasProcessStructure, true)
    assert.equal(clearedLinesOnly.sheet.data.length, 0)

    const clearedDefectsOnly = buildPreview({
      file: excelFile([doubleHeaderSheet()]),
      lines: new Set(['L1', 'L2']),
      defects: new Set(['D1', 'D2']),
      selectedLines: ['L1'],
      selectedDefects: [],
    })
    assert.equal(clearedDefectsOnly.hasProcessStructure, true)
    assert.equal(clearedDefectsOnly.sheet.data.length, 0)

    const picked = buildPreview({
      file: excelFile([doubleHeaderSheet()]),
      lines: new Set(['L1', 'L2']),
      defects: new Set(['D1', 'D2']),
      selectedLines: ['L1'],
      selectedDefects: ['D1'],
      layout: { direction: 'horizontal', groupSize: 4 },
    })
    assert.equal(picked.hasProcessStructure, true)
    assert.deepEqual(picked.sheet.data[0], [
      '制绒',
      '数量',
      '',
      '碱抛',
      '数量',
      '',
      '丝网印刷',
      '数量',
    ])
    assert.deepEqual(picked.sheet.data[1], [
      'EQ_B',
      1,
      '',
      'JP_1',
      1,
      '',
      'YS_1',
      1,
    ])
    assert.deepEqual(picked.sheet.data[2], [
      '总计',
      1,
      '',
      '总计',
      1,
      '',
      '总计',
      1,
    ])

    // 全选维度时保留线别为空的行，确保全量总计一致
    const withBlankLine: ExcelSheet = {
      name: 'BlankLine',
      data: [
        ['WaferID', '线别', '不良项', '制绒进站时间', '制绒设备ID'],
        ['W1', 'L1', 'D1', 't1', 'EQ1'],
        ['W2', '', 'D1', 't1', 'EQ2'],
      ],
      rowCount: 3,
      colCount: 5,
    }
    const fullWithBlank = buildPreview({
      file: excelFile([withBlankLine]),
      lines: new Set(['L1']),
      defects: new Set(['D1']),
      selectedLines: ['L1'],
      selectedDefects: ['D1'],
    })
    assert.deepEqual(fullWithBlank.sheet.data[3], ['总计', 2])
  })

  await test('excel: 多工作表按 sheetIndex 切换、非制程表识别与首尾空格裁剪匹配', async () => {
    const coverSheet: ExcelSheet = {
      name: '汇总说明',
      data: [
        ['报表日期', '2026-11-28'],
        ['备注', '仅供内部汇总'],
      ],
      rowCount: 2,
      colCount: 2,
    }
    const secondSheet: ExcelSheet = {
      name: '二车间明细',
      data: [
        ['WaferID', '线别', '不良项', '退火', ''],
        ['', '', '', '进站时间', '设备ID'],
        ['W9', ' L3 ', ' D9 ', 't1', ' EQ9 '],
      ],
      rowCount: 3,
      colCount: 5,
    }
    const multiFile = excelFile([coverSheet, secondSheet])

    const coverPreview = buildPreview({
      file: multiFile,
      sheetIndex: 0,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
    })
    assert.equal(coverPreview.hasProcessStructure, false)
    assert.equal(coverPreview.sheet.data.length, 0)
    assert.equal(coverPreview.allLines.size, 0)

    const secondPreview = buildPreview({
      file: multiFile,
      sheetIndex: 1,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
    })
    assert.equal(secondPreview.hasProcessStructure, true)
    assert.equal(secondPreview.sheet.name, '二车间明细')
    assert.deepEqual(secondPreview.nextSelectedLines, ['L3'])
    assert.deepEqual(secondPreview.nextSelectedDefects, ['D9'])
    assert.deepEqual(secondPreview.sheet.data, [
      ['退火', '数量'],
      ['EQ9', 1],
      ['总计', 1],
    ])

    const filteredWithTrim = buildPreview({
      file: multiFile,
      sheetIndex: 1,
      lines: new Set(['L3']),
      defects: new Set(['D9']),
      selectedLines: ['L3'],
      selectedDefects: ['D9'],
    })
    assert.deepEqual(filteredWithTrim.sheet.data[1], ['EQ9', 1])

    const fallbackOutOfBounds = buildPreview({
      file: multiFile,
      sheetIndex: 99,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
    })
    assert.equal(fallbackOutOfBounds.hasProcessStructure, false)
  })
}

const discoveryTests = async () => {
  await test('入口类别: 描述表覆盖 lxt / pl / aoi', async () => {
    const categories = Object.keys(ENTRY_DESCRIPTORS) as Array<
      keyof typeof ENTRY_DESCRIPTORS
    >
    assert.deepEqual([...categories].sort(), ['aoi', 'lxt', 'pl'])

    for (const category of categories) {
      const descriptor = ENTRY_DESCRIPTORS[category]

      assert.ok(descriptor.label, category)
      assert.equal(typeof descriptor.discover, 'function', category)
      assert.equal(typeof descriptor.merge, 'function', category)
    }
  })

  await test('入口识别: 合并统计新增 / 移除 / 地址变化', async () => {
    const previous = [
      {
        plant: '东区',
        name: '7A',
        key: '东区/7A',
        host: '\\\\10.0.0.1',
        share: 'el' as const,
        stale: false,
      },
      {
        plant: '东区',
        name: '7B',
        key: '东区/7B',
        host: '\\\\10.0.0.2',
        share: null,
        stale: false,
      },
    ]

    const merged = ENTRY_DESCRIPTORS.lxt.merge(previous, [
      { plant: '东区', name: '7A', host: '\\\\10.0.0.9' },
      { plant: '东区', name: '7C', host: '\\\\10.0.0.3' },
    ])

    assert.equal(merged.added, 1)
    assert.equal(merged.removed, 1)
    assert.equal(merged.relocated, 1)

    const byKey = new Map(
      merged.machines.map((machine) => [machine.key, machine]),
    )

    assert.equal(byKey.get('东区/7A')?.host, '\\\\10.0.0.9')
    assert.equal(byKey.get('东区/7A')?.share, null, '地址变化必须清掉共享缓存')
    assert.equal(byKey.get('东区/7B')?.stale, true)
    assert.equal(byKey.get('东区/7C')?.stale, false)
  })

  await test('统一入口动作与共享批量落盘: 46 台 reprobeShares 只触发 1 次写盘', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qf-entry-actions-'))
    const file = join(dir, 'settings.json')
    let serializeCount = 0

    const store = createSettingsStore<AppSettings>({
      file,
      fallback: defaultSettings,
      isSupported: isAppSettings,
      normalize: normalizeSettings,
      serialize: ({ envOverrides: _runtime, ...persisted }) => {
        serializeCount += 1
        return persisted
      },
    })

    let elList: Array<{ name: string; plant: string }> = [
      { name: 'A01', plant: 'east' },
      { name: 'B01', plant: 'west' },
    ]

    const actions = createCategoryEntryActions(store, {
      discoverEl: async () => elList,
      discoverShortcut: async () => ({
        machines: Array.from({ length: 46 }, (_, i) => ({
          plant: '东区',
          name: `${i + 1}A`,
          host: `\\\\10.0.0.${i + 1}`,
        })),
        skipped: [],
      }),
      probeLxt: async (host) => (host.endsWith('.1') ? null : 'SaveImages'),
      today: () => '20261104',
    })

    // EL setup + refresh 统计新增与移除
    const firstEl = await actions.setupEntry('el', '\\\\10.0.0.9\\DC')
    assert.equal(firstEl.added, 2)
    assert.equal(firstEl.removed, 0)

    elList = [
      { name: 'A01', plant: 'east' },
      { name: 'A02', plant: 'east' },
    ]
    const refreshedEl = await actions.refreshEntry('el')
    assert.equal(refreshedEl.added, 1)
    assert.equal(refreshedEl.removed, 1)

    // LXT 46 台重探：1 台返回 null 保留原缓存，45 台合并为单次原子写盘
    await actions.setupEntry('lxt', '\\\\10.0.0.9\\lxt')
    serializeCount = 0

    const afterReprobe = await actions.reprobeShares('lxt')
    assert.equal(
      serializeCount,
      1,
      '46 台机台探测结果必须合并为 1 次原子写盘，不得逐台写 45 次',
    )
    assert.equal(afterReprobe.categories.lxt.machines[0]?.share, null)
    assert.equal(
      afterReprobe.categories.lxt.machines.filter(
        (m) => m.share === 'SaveImages',
      ).length,
      45,
    )
  })

  await test('扫描任务装配: 四类统一校验、单厂区拦截、过期机台剔除与 AOI 归一化', async () => {
    const settings = defaultSettings()
    settings.categories.el.entryRoot = '\\\\10.0.0.1\\DC'
    settings.categories.el.machines = [
      { name: 'A01', plant: 'east' },
      { name: 'B01', plant: 'west' },
    ]
    settings.categories.lxt.entryRoot = '\\\\10.0.0.1\\lxt'
    settings.categories.lxt.machines = [
      {
        plant: '东区',
        name: '7A',
        key: '东区/7A',
        host: '\\\\10.0.0.11',
        share: 'SaveImages',
        stale: false,
      },
      {
        plant: '东区',
        name: '7B',
        key: '东区/7B',
        host: '\\\\10.0.0.12',
        share: null,
        stale: true,
      },
      {
        plant: '西区',
        name: '8A',
        key: '西区/8A',
        host: '\\\\10.0.0.13',
        share: 'el',
        stale: false,
      },
    ]
    settings.categories.aoi.entryRoot = '\\\\10.0.0.1\\aoi'
    settings.categories.aoi.machines = [
      {
        plant: '东区',
        name: '1A正检',
        key: '东区/1A正检',
        host: '\\\\10.0.0.31',
        share: null,
        stale: false,
      },
    ]

    // 跨厂区混扫必须拒绝
    assert.throws(
      () =>
        prepareScanTask(settings, {
          category: 'el',
          machines: ['A01', 'B01'],
          date: '20261104',
          shift: '白班',
          slots: ['8'],
          types: ['NG'],
        }),
      /只能选择一个厂区/,
    )

    // LXT 自动剔除 stale 机台
    const lxtPrepared = prepareScanTask(settings, {
      category: 'lxt',
      machines: ['东区/7A', '东区/7B'],
      date: '20261104',
      shift: '白班',
      slots: ['8'],
      types: ['NG'],
    })
    assert.deepEqual(lxtPrepared.params.machines, ['东区/7A'])

    // AOI 强制清空 slots 并把缺省图片类型补齐为 whole
    const aoiPrepared = prepareScanTask(settings, {
      category: 'aoi',
      machines: ['东区/1A正检'],
      date: '20261104',
      shift: '白班',
      slots: ['8', '9'],
      types: ['色差'],
    })
    assert.deepEqual(aoiPrepared.params.slots, [])
    assert.equal(aoiPrepared.params.aoiImageKind, 'whole')
  })
}

const resolverSeamTests = async () => {
  const result = (
    status: DirReadResult['status'],
    dirs: string[] = [],
  ): DirReadResult => ({
    status,
    dirs,
    files: [],
    elapsedMs: 0,
  })

  await test('resolver: LXT 缓存命中本次日期时只读缓存候选', async () => {
    const calls: string[] = []
    const persisted: Array<string | null> = []
    const host = '\\\\10.0.0.1'

    const resolver = createLxtResolver({
      hosts: new Map([['东区/7A', host]]),
      shares: new Map<string, ShareState<LxtShare>>([['东区/7A', 'el']]),
      date: '20261104',
      onShare: (_machine, share) => persisted.push(share),
      read: async (path) => {
        calls.push(path)
        return path.endsWith('A-01-B')
          ? result('ok', ['20261104'])
          : result('ok')
      },
    })

    const resolved = await resolver.resolve('东区/7A')

    assert.equal(resolved.ok, true)
    assert.match(asPosix(resolved.base), /\/el\/A-01-B$/)
    assert.equal(calls.length, 2, '只读缓存候选的共享根与固定层')
    assert.equal(persisted.length, 0, '命中缓存不应回写')
  })

  await test('resolver: LXT 空串缓存直接给结论，零读取', async () => {
    const calls: string[] = []

    const resolver = createLxtResolver({
      hosts: new Map([['东区/7A', '\\\\10.0.0.1']]),
      shares: new Map<string, ShareState<LxtShare>>([['东区/7A', '']]),
      date: '20261104',
      onShare: () => undefined,
      read: async (path) => {
        calls.push(path)
        return result('ok')
      },
    })

    const resolved = await resolver.resolve('东区/7A')

    assert.equal(resolved.ok, false)
    assert.equal(resolved.unreachable, 'share')
    assert.equal(calls.length, 0)
  })

  await test('resolver: LXT 缓存不可达时切到另一边并回写', async () => {
    const persisted: Array<string | null> = []

    const resolver = createLxtResolver({
      hosts: new Map([['东区/7A', '\\\\10.0.0.1']]),
      shares: new Map<string, ShareState<LxtShare>>([['东区/7A', 'el']]),
      date: '20261104',
      onShare: (_machine, share) => persisted.push(share),
      read: async (path) => {
        if (asPosix(path).includes('/el')) return result('unreachable')
        return path.endsWith('A-01-B')
          ? result('ok', ['20261104'])
          : result('ok')
      },
    })

    const resolved = await resolver.resolve('东区/7A')

    assert.equal(resolved.ok, true)
    assert.match(resolved.base, /SaveImages/)
    assert.deepEqual(persisted, ['SaveImages'])
  })

  await test('resolver: LXT 两边都没有固定层时落盘空串', async () => {
    const persisted: Array<string | null> = []

    const resolver = createLxtResolver({
      hosts: new Map([['东区/7A', '\\\\10.0.0.1']]),
      shares: new Map<string, ShareState<LxtShare>>([['东区/7A', null]]),
      date: '20261104',
      onShare: (_machine, share) => persisted.push(share),
      read: async (path) => result(path.endsWith('A-01-B') ? 'missing' : 'ok'),
    })

    const resolved = await resolver.resolve('东区/7A')

    assert.equal(resolved.ok, false)
    assert.equal(resolved.unreachable, 'share')
    assert.deepEqual(persisted, [''])
  })

  await test('resolver: PL 缓存命中本次日期时提前返回', async () => {
    const calls: string[] = []

    const resolver = createPlResolver({
      hosts: new Map([['东区/3C', '\\\\10.0.0.2']]),
      shares: new Map<string, ShareState>([['东区/3C', 'pl-3c']]),
      date: '20261104',
      onShare: () => undefined,
      read: async (path) => {
        calls.push(path)
        return path.endsWith('Matting')
          ? result('ok', ['2026.11.04'])
          : result('ok')
      },
    })

    const resolved = await resolver.resolve('东区/3C')

    assert.equal(resolved.ok, true)
    assert.match(asPosix(resolved.base), /pl-3c\/Matting$/)
    assert.equal(calls.length, 2)
  })

  await test('resolver: PL 缓存名 missing 且其它候选认证失败时回退 null', async () => {
    const host = '\\\\10.0.0.2'
    const persisted: Array<string | null> = []

    const resolver = createPlResolver({
      hosts: new Map([['东区/3C', host]]),
      shares: new Map<string, ShareState>([['东区/3C', 'pl-3c']]),
      date: '20261104',
      onShare: (_machine, share) => persisted.push(share),
      read: async (path) => {
        if (asPosix(path).includes(`${asPosix(host)}/pl-3c`)) {
          return result('missing')
        }
        return result('unreadable')
      },
    })

    const resolved = await resolver.resolve('东区/3C')

    assert.equal(resolved.ok, false)
    assert.equal(resolved.unreachable, 'auth')
    assert.deepEqual(persisted, [null], '缓存名失效后回退为未探测')
  })

  await test('resolver: probe 函数同样接受注入 reader', async () => {
    const lxt = await probeLxtShare('\\\\10.0.0.3', '20261104', async (path) =>
      asPosix(path).endsWith('SaveImages/A-01-B')
        ? result('ok', ['20261104'])
        : result('ok'),
    )

    assert.equal(lxt, 'SaveImages')

    const pl = await probePlShare(
      '\\\\10.0.0.4',
      '3C',
      '东区',
      '20261104',
      async (path) =>
        asPosix(path).endsWith('pl-03c/Matting')
          ? result('ok', ['2026.11.04'])
          : result('ok'),
    )

    assert.equal(pl, 'pl-03c')
  })

  await test('resolver: LXT 两边网络不可达时保留旧缓存', async () => {
    const persisted: Array<string | null> = []

    const resolver = createLxtResolver({
      hosts: new Map([['东区/7A', '\\\\10.0.0.1']]),
      shares: new Map<string, ShareState<LxtShare>>([['东区/7A', 'el']]),
      date: '20261104',
      onShare: (_machine, share) => persisted.push(share),
      read: async () => result('unreachable'),
    })

    const resolved = await resolver.resolve('东区/7A')

    assert.equal(resolved.ok, false)
    assert.equal(resolved.unreachable, 'network')
    assert.deepEqual(persisted, [], '断网时不能把缓存清成空串或 null')
  })

  await test('resolver: PL 无缓存时按候选顺序与日期挑选', async () => {
    const host = '\\\\10.0.0.5'

    const resolver = createPlResolver({
      hosts: new Map([['东区/10B', host]]),
      shares: new Map<string, ShareState>([['东区/10B', null]]),
      date: '20261104',
      onShare: () => undefined,
      read: async (path) => {
        if (path.includes('东区pl-10b') && path.endsWith('Matting')) {
          return result('ok', ['2026.11.04'])
        }
        if (asPosix(path).endsWith('pl-10b/Matting')) {
          return result('ok', ['2026.10.01'])
        }

        return result('ok')
      },
    })

    const resolved = await resolver.resolve('东区/10B')

    assert.equal(resolved.ok, true)
    assert.match(
      asPosix(resolved.base),
      /东区pl-10b\/Matting$/,
      '只有带厂区前缀的候选包含本次日期',
    )
  })
}

/* ---------------------------------------------------------------- 主流程 */

const main = async () => {
  console.log('\n[1] fsx 错误分类')
  await fsxTests()
  console.log('\n[2] 力禧特两步探测')
  await lxtTests()
  console.log('\n[3] 复制规划与重试')
  await copyTests()
  console.log('\n[4] 扫描任务端到端')
  await scanTests()
  console.log('\n[5] 图片扩展名')
  await imageTests()
  console.log('\n[6] 断网熔断与阶段判定')
  await breakerTests()
  console.log('\n[7] 日志格式与序列化')
  await logFormatTests()
  console.log('\n[8] 日志运行时与清理')
  await loggerRuntimeTests()
  console.log('\n[9] 日志 IPC 摘要与设置归一化')
  await logIpcTests()
  console.log('\n[10] 目录失败诊断')
  await diagnosisTests()
  console.log('\n[11] 共享名探测')
  await shareProbeTests()
  console.log('\n[12] 历史记录 store')
  await historyStoreTests()
  console.log('\n[13] 扫描页参数派生')
  await scanParamsTests()
  console.log('\n[14] 复制 read model')
  await copyReadModelTests()
  console.log('\n[15] 任务表淘汰')
  await taskTableTests()
  console.log('\n[16] 森标 AOI 图片类型与检测面')
  await aoiTests()
  console.log('\n[17] 配置契约')
  await settingsContractTests()
  console.log('\n[18] 自动更新')
  await updateTests()
  console.log('\n[19] 任务生命周期')
  await lifecycleTests()
  console.log('\n[20] 结果归档')
  await archiveTests()
  console.log('\n[21] 扫描进度账本')
  await ledgerTests()
  console.log('\n[22] IPC 通道描述表')
  await ipcContractTests()
  console.log('\n[23] 扫描范围')
  await scanScopeTests()
  console.log('\n[24] 设置持久化内核')
  await settingsStoreTests()
  console.log('\n[25] 扫描展示模型')
  await scanReadModelTests()
  console.log('\n[26] Excel 预览管线')
  await excelPipelineTests()
  console.log('\n[27] 入口类别装配')
  await discoveryTests()
  console.log('\n[28] resolver read seam')
  await resolverSeamTests()
  console.log('\n[29] 网络前置守卫、错误隔离与 Excel 工序过滤')
  await networkGuardAndProcessFilterTests()

  const failed = results.filter((r) => !r.ok)
  console.log(`\n共 ${results.length} 项，失败 ${failed.length} 项`)

  if (failed.length) process.exitCode = 1
}

async function networkGuardAndProcessFilterTests(): Promise<void> {
  await test('网络前置守卫: 解析中英文 netsh 输出与 UNC 主机提取', () => {
    const zhOutput = [
      '系统上有 1 个接口:',
      '    名称                   : WLAN 3',
      '    状态                   : 已连接',
      '    SSID                   : JA-PDA',
      '    BSSID                  : aa:bb:cc:dd:ee:ff',
    ].join('\r\n')
    assert.equal(parseNetshWifiSsid(zhOutput), 'JA-PDA')

    const enOutput = [
      'There is 1 interface on the system:',
      '    Name                   : Wi-Fi',
      '    State                  : connected',
      '    SSID                   : JA-PC',
      '    BSSID                  : 11:22:33:44:55:66',
    ].join('\n')
    assert.equal(parseNetshWifiSsid(enOutput), 'JA-PC')

    const disconnected = [
      '    Name                   : Wi-Fi',
      '    State                  : disconnected',
      '    SSID                   : JA-PDA',
    ].join('\n')
    assert.equal(parseNetshWifiSsid(disconnected), null)

    assert.equal(
      extractUncHost('\\\\10.108.164.2\\qj-dc-el\\DC'),
      '10.108.164.2',
    )
    assert.equal(extractUncHost('D:\\桌面\\森标'), null)

    assert.equal(resolveMockNetworkEnv(undefined), null)
    assert.deepEqual(resolveMockNetworkEnv('offline'), {
      online: false,
      wifiSsid: null,
    })
    assert.deepEqual(resolveMockNetworkEnv('wired'), {
      online: true,
      wifiSsid: null,
    })
    assert.deepEqual(resolveMockNetworkEnv('JA-PDA'), {
      online: true,
      wifiSsid: 'JA-PDA',
    })
  })

  await test('网络前置守卫: EL 与三类机台按 ADR-0001 判定', () => {
    // EL: 在 JA-PDA 或断网时拦截，在 JA-PC 或有线时放行
    assert.equal(
      evaluateCategoryNetwork('el', { online: true, wifiSsid: 'JA-PDA' }).ok,
      false,
    )
    assert.equal(
      evaluateCategoryNetwork('el', { online: false, wifiSsid: null }).ok,
      false,
    )
    assert.equal(
      evaluateCategoryNetwork('el', { online: true, wifiSsid: 'JA-PC' }).ok,
      true,
    )
    assert.equal(
      evaluateCategoryNetwork('el', { online: true, wifiSsid: null }).ok,
      true,
    )

    // 三类机台: 仅在 JA-PDA 下放行，JA-PC / 有线 / 断网均拦截
    for (const cat of ['lxt', 'pl', 'aoi'] as const) {
      assert.equal(
        evaluateCategoryNetwork(cat, { online: true, wifiSsid: 'JA-PDA' }).ok,
        true,
      )
      assert.equal(
        evaluateCategoryNetwork(cat, { online: true, wifiSsid: 'JA-PC' }).ok,
        false,
      )
      assert.equal(
        evaluateCategoryNetwork(cat, { online: true, wifiSsid: null }).ok,
        false,
      )
      assert.equal(
        evaluateCategoryNetwork(cat, { online: false, wifiSsid: null }).ok,
        false,
      )
    }
  })

  await test('错误归因: EL 不可达文案提示办公网络而非 JA-PDA', () => {
    const failure = describePrefixFailure({
      statuses: ['unreachable'],
      layer: 'EL',
      category: 'el',
      network: { subject: 'B01-A', quote: true },
      auth: {
        subject: '\\\\10.108.164.2\\qj-dc-el\\DC\\B01-A\\EL',
        quote: true,
      },
      denied: { subject: 'B01-A/EL', quote: true },
    })
    assert.ok(failure)
    assert.equal(failure.unreachable, 'network')
    assert.ok(failure.reason.includes('JA-PC'))
    assert.ok(!failure.reason.includes('JA-PDA'))
  })

  await test('设置 Store: 品类入口报错按 category 隔离且 clearEntry 生效', async () => {
    const base = defaultSettings()
    const store = createRendererSettingsStore({
      readSettings: async () => base,
      setupEntryRoot: async (category) => {
        if (category === 'el') throw new Error('EL 目录不可达')
        return { settings: base, added: 0, removed: 0, relocated: 0 }
      },
      refreshEntryMachines: async () => ({
        settings: base,
        added: 0,
        removed: 0,
        relocated: 0,
      }),
      clearEntryRoot: async () => base,
      reprobeShares: async () => base,
      setHistoryLimit: async () => base,
      setExcelHistoryLimit: async () => base,
      savePreferences: async () => base,
      setTypeCatalog: async () => base,
    })

    await store.getState().setupEntry('el', '\\\\10.108.164.2\\qj-dc-el\\DC')
    assert.ok(
      selectCategoryError('el')(store.getState())?.includes('EL 目录不可达'),
    )
    assert.equal(selectCategoryError('aoi')(store.getState()), null)
    assert.equal(selectCategoryError('lxt')(store.getState()), null)
    assert.equal(selectCategoryError('pl')(store.getState()), null)
    assert.equal(store.getState().error, null)

    const cleared = await store.getState().clearEntry('el')
    assert.equal(cleared, true)
    assert.equal(selectCategoryError('el')(store.getState()), null)
  })

  await test('Excel 预览管线: 工序过滤支持剔除工序块、清空返回空表及旧历史缺省全选', () => {
    const file: ExcelFile = {
      id: 'proc-filter-test',
      name: 'proc.xlsx',
      size: '1 KB',
      sheets: [
        {
          name: 'sheet1',
          data: [
            ['RunID', '线别', '不良项', '制绒', '', '扩散', ''],
            ['', '', '', '进站时间', '设备ID', '进站时间', '设备ID'],
            ['R1', 'L1', '划伤', 't1', 'ZR-01', 't2', 'KS-01'],
            ['R2', 'L1', '脏污', 't1', 'ZR-02', 't2', 'KS-01'],
          ],
          rowCount: 4,
          colCount: 7,
        },
      ],
    }

    // 首次加载（selectedProcesses: null）默认全选全部工序
    const initial = buildPreview({
      file,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
      selectedProcesses: null,
    })
    assert.deepEqual(initial.allProcesses, ['制绒', '扩散'])
    assert.deepEqual(initial.nextSelectedProcesses, ['制绒', '扩散'])
    const initialFlat = initial.sheet.data.flat().map(String)
    assert.ok(initialFlat.includes('制绒'))
    assert.ok(initialFlat.includes('扩散'))

    // 仅保留「扩散」，移除「制绒」工序块
    const onlyKs = buildPreview({
      file,
      lines: initial.allLines,
      defects: initial.allDefects,
      selectedLines: ['L1'],
      selectedDefects: ['划伤', '脏污'],
      selectedProcesses: ['扩散'],
    })
    const onlyKsFlat = onlyKs.sheet.data.flat().map(String)
    assert.ok(!onlyKsFlat.includes('制绒'))
    assert.ok(onlyKsFlat.includes('扩散'))

    // 清空工序返回空表
    const emptyProc = buildPreview({
      file,
      lines: initial.allLines,
      defects: initial.allDefects,
      selectedLines: ['L1'],
      selectedDefects: ['划伤', '脏污'],
      selectedProcesses: [],
    })
    assert.equal(emptyProc.sheet.data.length, 0)
  })

  await test('复制: 远程源目录全部被清理时直接中止且不建空目录，部分缺失记可读中文', async () => {
    let mkdirCalls = 0
    let copyCalls = 0
    const allMissingRunner = new CopyTaskRunner({
      scanTaskId: 'scan-missing-all',
      targetDir: '/tmp/target-all-missing',
      params: { machines: ['M1'], layout: 'flat', conflict: 'skip' },
      images: [
        {
          machine: 'M1',
          path: 'M1/a.png',
          absolutePath: '/remote/old/a.png',
          name: 'a.png',
          segments: ['M1', 'a.png'],
          size: 100,
        },
      ],
      emit: () => {},
      fs: {
        dirExists: async () => false,
        mkdir: async () => {
          mkdirCalls += 1
        },
        copyFile: async () => {
          copyCalls += 1
        },
        writeFile: async () => {},
        rename: async () => {},
        rm: async () => {},
      },
    })

    allMissingRunner.start()
    await allMissingRunner.waitSettled()
    const failedSnap = allMissingRunner.snapshot()
    assert.equal(failedSnap.status, 'failed')
    assert.ok(failedSnap.error?.includes('远程源目录已被清理'))
    assert.equal(mkdirCalls, 0)
    assert.equal(copyCalls, 0)

    const copiedFiles: string[] = []
    const partialRunner = new CopyTaskRunner({
      scanTaskId: 'scan-missing-partial',
      targetDir: '/tmp/target-partial-missing',
      params: { machines: ['M1', 'M2'], layout: 'flat', conflict: 'skip' },
      images: [
        {
          machine: 'M1',
          path: 'M1/a.png',
          absolutePath: '/remote/exists/a.png',
          name: 'a.png',
          segments: ['M1', 'a.png'],
          size: 100,
        },
        {
          machine: 'M2',
          path: 'M2/b.png',
          absolutePath: '/remote/gone/b.png',
          name: 'b.png',
          segments: ['M2', 'b.png'],
          size: 100,
        },
      ],
      emit: () => {},
      fs: {
        dirExists: async (dir) => dir.includes('exists'),
        mkdir: async () => {},
        copyFile: async (src) => {
          copiedFiles.push(src)
        },
        writeFile: async () => {},
        rename: async () => {},
        rm: async () => {},
      },
    })

    partialRunner.start()
    await partialRunner.waitSettled()
    const partialSnap = partialRunner.snapshot()
    assert.equal(partialSnap.status, 'completed')
    assert.deepEqual(copiedFiles, ['/remote/exists/a.png'])
    assert.equal(partialSnap.progress.copied, 1)
    assert.equal(partialSnap.progress.failed, 1)
    assert.equal(
      partialSnap.failures[0]?.reason,
      '源文件不存在，可能已被远程清理',
    )
  })

  await test('Excel 预览管线: 无名工序单行表头支持简码众数推断、空列兜底与重名去重', () => {
    const sheet: ExcelSheet = {
      name: 'sheet1',
      data: [
        [
          'RunID',
          'WaferID',
          '线别',
          '不良项',
          '进站时间',
          '设备ID',
          '进站时间',
          '设备ID',
          '进站时间',
          '设备ID',
          '进站时间',
          '设备',
        ],
        [
          'R1',
          'W1',
          'L1',
          '划伤',
          't1',
          '101_01_02_ZR_SL_A01',
          't2',
          '101_02_02_PY_ZD_A02',
          't3',
          '',
          't4',
          '101_03_02_ZR_SL_A03',
        ],
        [
          'R2',
          'W2',
          'L1',
          '脏污',
          't1',
          '101_01_02_ZR_SL_A02',
          't2',
          '101_02_02_DH_A02',
          't3',
          '101_01_02_999_A01',
          't4',
          '101_04_02_ZR_SL_A04',
        ],
        [
          'R3',
          'W3',
          'L2',
          '划伤',
          't1',
          '101_01_02_ZR_SL_A01',
          't2',
          '101_02_02_PY_ZD_A03',
          't3',
          'SHORT-DEV',
          't4',
          '101_04_02_ZR_SL_A04',
        ],
      ],
      rowCount: 4,
      colCount: 12,
    }

    const parsed = parseSheet(sheet)
    assert.equal(parsed.headerMode, 'single-anonymous')
    assert.deepEqual(
      parsed.processes.map((p) => p.name),
      ['ZR', 'PY', '工序3', 'ZR (2)'],
    )
    assert.equal(parsed.rows.length, 3)

    const file: ExcelFile = {
      id: 'anon-single-test',
      name: 'anon.xlsx',
      size: '1 KB',
      sheets: [sheet],
    }
    const initialPreview = buildPreview({
      file,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
      selectedProcesses: null,
    })
    assert.equal(initialPreview.hasProcessStructure, true)
    assert.deepEqual(initialPreview.allProcesses, [
      'ZR',
      'PY',
      '工序3',
      'ZR (2)',
    ])

    const filteredPreview = buildPreview({
      file,
      lines: initialPreview.allLines,
      defects: initialPreview.allDefects,
      selectedLines: Array.from(initialPreview.allLines),
      selectedDefects: Array.from(initialPreview.allDefects),
      selectedProcesses: ['ZR (2)'],
    })
    const flat = filteredPreview.sheet.data.flat().map(String)
    assert.ok(flat.includes('ZR (2)'))
    assert.ok(!flat.includes('PY'))
  })

  await test('Excel 样本夹具: docs/samples/excel 三类真实文件端到端解析校验', async () => {
    const loadSampleFile = async (filename: string): Promise<ExcelFile> => {
      const fullPath = join(process.cwd(), 'docs/samples/excel', filename)
      assert.ok(existsSync(fullPath), `样本文件缺失: ${fullPath}`)
      const buf = await readFile(fullPath)
      const sheets = await readExcelBuffer(buf)
      return {
        id: filename,
        name: filename,
        size: `${buf.byteLength} B`,
        sheets,
      }
    }

    // 1. 标准单行表头样本
    const singleFile = await loadSampleFile('single-header.xlsx')
    const singleParsed = parseSheet(singleFile.sheets[0])
    assert.equal(singleParsed.headerMode, 'single')
    assert.equal(singleParsed.processes.length, 12)
    assert.ok(singleParsed.rows.length > 0)
    // 透视结果页（Sheet2）不应被误识别为原始工序表
    assert.equal(parseSheet(singleFile.sheets[1]).headerMode, null)

    // 2. 双行表头样本
    const doubleFile = await loadSampleFile('double-header.xlsx')
    const doubleParsed = parseSheet(doubleFile.sheets[0])
    assert.equal(doubleParsed.headerMode, 'double')
    assert.equal(doubleParsed.processes.length, 12)
    assert.equal(parseSheet(doubleFile.sheets[1]).headerMode, null)

    // 3. 无名工序单行表头样本（双行表头删去首行工序名的变体）
    const variantFile = await loadSampleFile('single-anonymous-header.xlsx')
    const variantParsed = parseSheet(variantFile.sheets[0])
    assert.equal(variantParsed.headerMode, 'single-anonymous')
    assert.deepEqual(
      variantParsed.processes.map((p) => p.name),
      [
        'ZR',
        'PY',
        'DH',
        'BSG',
        'POLY',
        'TH',
        'BPF',
        'PSG',
        'ALD',
        'ZM',
        'BM',
        'YS',
      ],
    )
    assert.equal(variantParsed.rows.length, doubleParsed.rows.length)

    // 变体与双行原表生成的各工序块设备分布与总计必须完全一致
    const doubleBlocks = buildProcessStatBlocks(
      doubleParsed.processes,
      doubleParsed.rows,
    )
    const variantBlocks = buildProcessStatBlocks(
      variantParsed.processes,
      variantParsed.rows,
    )
    assert.equal(variantBlocks.length, doubleBlocks.length)
    for (let i = 0; i < doubleBlocks.length; i++) {
      assert.equal(variantBlocks[i].total, doubleBlocks[i].total)
      assert.deepEqual(variantBlocks[i].items, doubleBlocks[i].items)
    }

    const variantPreview = buildPreview({
      file: variantFile,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
      selectedProcesses: null,
    })
    assert.equal(variantPreview.hasProcessStructure, true)
    assert.equal(variantPreview.allProcesses.length, 12)
  })

  await test('Excel 导出: 本地时间文件名格式与非法字符清理', () => {
    const fixed = new Date(2026, 11, 5, 18, 8, 30)
    assert.equal(
      buildExcelExportFileName('sheet1', fixed),
      'sheet1-20261205-180830.xlsx',
    )
    assert.equal(
      buildExcelExportFileName('Sheet:1/2*?', fixed),
      'Sheet_1_2__-20261205-180830.xlsx',
    )
    assert.equal(
      buildExcelExportFileName('   ', fixed),
      'sheet-20261205-180830.xlsx',
    )
  })

  await test('Excel 导出: ExcelJS 生成带样式工作簿并对齐浅色预览规则', async () => {
    const rows = [
      ['制绒', '数量', '', '硼氧', '数量'],
      ['101_03_02_ZR_SL_A03', 37, '', '101_14_02_PY_ZD_A14', 1200],
      ['总计', 37, '', '总计', 1200],
      ['', '', '', '', ''],
      ['丝网印刷', '数量', '', '', ''],
      ['101_05_02_YS_A05B', 5, '', '', ''],
      ['总计', 5, '', '', ''],
    ]

    const buf = await buildStyledExcelBuffer(rows, '解析结果')
    assert.ok(buf.byteLength > 0)

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buf as unknown as ArrayBuffer)
    const ws = wb.getWorksheet('解析结果')
    assert.ok(ws, '应包含「解析结果」工作表')

    // 表头行：加粗、微软雅黑 10pt、#F8F9FA 底色、左/右对齐
    const hLeft = ws.getCell('A1')
    const hRight = ws.getCell('B1')
    assert.equal(hLeft.font?.name, 'Microsoft YaHei')
    assert.equal(hLeft.font?.size, 10)
    assert.equal(hLeft.font?.bold, true)
    assert.equal(hLeft.alignment?.horizontal, 'left')
    assert.equal(hRight.alignment?.horizontal, 'right')
    assert.equal(
      hLeft.fill?.type === 'pattern' ? hLeft.fill.fgColor?.argb : undefined,
      'FFF8F9FA',
    )
    assert.equal(hLeft.border?.top?.color?.argb, 'FFDEE2E6')
    assert.equal(hLeft.border?.bottom?.color?.argb, 'FFDEE2E6')

    // 数据行：非加粗、数量列右对齐且带 #,##0 格式
    const dLeft = ws.getCell('A2')
    const dRight = ws.getCell('E2')
    assert.equal(dLeft.font?.bold, undefined)
    assert.equal(dRight.value, 1200)
    assert.equal(dRight.numFmt, '#,##0')
    assert.equal(dRight.alignment?.horizontal, 'right')
    assert.equal(dLeft.border?.bottom?.color?.argb, 'FFDEE2E6')

    // 总计行：加粗、顶边框 #CED4DA、底边框 #DEE2E6
    const tLeft = ws.getCell('A3')
    const tRight = ws.getCell('B3')
    assert.equal(tLeft.font?.bold, true)
    assert.equal(tLeft.border?.top?.color?.argb, 'FFCED4DA')
    assert.equal(tLeft.border?.bottom?.color?.argb, 'FFDEE2E6')
    assert.equal(tRight.numFmt, '#,##0')

    // 分隔行与分隔列：窄尺寸且透明无底色
    assert.equal(ws.getRow(1).height, 22)
    assert.equal(ws.getRow(4).height, 10)
    assert.equal(ws.getCell('C1').fill, undefined)
    assert.equal(ws.getCell('A4').fill, undefined)
    assert.equal(ws.getColumn(3).width, 2.5)
    assert.ok((ws.getColumn(1).width ?? 0) >= 20)
  })
}

await main()
