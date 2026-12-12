import assert from 'node:assert/strict'
import { writeFile, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { previewSizeLabel } from '../../src/renderer/features/copy/copyReadModel'
import {
  CopyTaskRunner,
  SpeedMeter,
  buildCopyPlan,
  filterByMachines,
  isActiveCopyFor,
  planPreview,
} from '../../src/main/services/copy/copy'
import { measureImageSizes } from '../../src/main/services/copy/measure'
import {
  copyStoreOf,
  createCopyStore,
} from '../../src/renderer/features/copy/copyStore'
import { scanStoreOf } from '../../src/renderer/features/scan/stores/scanStore'
import { elPlantOf } from '../../src/shared/ipc'
import { beforeAll, describe, it } from 'vitest'
import { createTempDirFactory } from '../helpers/tempDir'

const makeTempDir = createTempDirFactory()

describe('复制规划与重试', () => {
  let src = ''
  const images: {
    path: string
    absolutePath: string
    name: string
    machine: string
  }[] = []

  beforeAll(async () => {
    src = await makeTempDir('qf-src-')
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
  })

  it('复制: skip 策略只跳目标已有同名的那一张，不牵连同批其他图', async () => {
    // 现场场景：目标目录里已经有 img.jpg，源里除了 img.jpg 还有别的图
    const dst = await makeTempDir('qf-dst-a-')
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

  it('复制: 9 张同名且目标已有该名 → 全部跳过，不产生 img1..img8', async () => {
    // 这是必须保留的行为：目标已有 img.jpg 时，本批同名图若强行编号落盘，
    // 第二次跑同一批会生成 img1...img8 的副本，等于重复复制。
    const dst = await makeTempDir('qf-dst-b-')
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

  it('复制: rename 策略下 9 张全落盘且互不覆盖', async () => {
    const dst2 = await makeTempDir('qf-dst2-')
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

  it('复制: retry() 不再崩 action 未定义，且不重跑整批规划', async () => {
    const dst3 = await makeTempDir('qf-dst3-')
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

  it('复制: 有失败项时清单仍写全量', async () => {
    const dst5 = await makeTempDir('qf-dst6-')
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

  it('复制: retry() 在尾随反斜杠路径下也不崩', async () => {
    const dst4 = await makeTempDir('qf-dst4-')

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

  it('复制: retry() 按原分组目录落盘，不把绝对路径拼进目标目录', async () => {
    const dst = await makeTempDir('qf-dst-folder-')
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

  it('复制: 非图片文件不参与复制计划与总数', async () => {
    const dst = await makeTempDir('qf-dst-nonimage-')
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

  it('复制: .bmp 文件按图片参与计划（森标 AOI 原生格式）', async () => {
    const dst = await makeTempDir('qf-dst-bmp-')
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

  it('复制计划: 预览与执行共用同一份判定', async () => {
    const dst = await makeTempDir('qf-plan-')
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

  it('复制计划: 没选目录时只统计张数与分组', async () => {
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

  it('复制: 空机台列表表示一台都不选，不再等于全选', async () => {
    assert.equal(filterByMachines(images, []).length, 0)
    assert.equal(filterByMachines(images, ['A02-A']).length, images.length)
    assert.equal(filterByMachines(images, ['B01-A']).length, 0)
  })

  it('复制会话: 跟随扫描任务自动重置、保留目标目录，表头全选恢复渐进自动补选', async () => {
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

  it('复制: 实时网速按最近 5 秒滑动窗口', async () => {
    const meter = new SpeedMeter(5000, 250)

    meter.reset(0, 0)
    assert.equal(meter.value(0, 0), 0)
    assert.equal(meter.value(1000, 1_000_000), 1_000_000)
    assert.equal(meter.value(2000, 2_000_000), 1_000_000)
    // 窗口内没有新字节：旧样本被裁掉，速度归零而不是一直显示旧值
    assert.equal(meter.value(9000, 2_000_000), 0)
  })

  it('厂区: EL 机台名首字母决定东西区', async () => {
    assert.equal(elPlantOf('A02-A'), 'east')
    assert.equal(elPlantOf('a-LXJC-01'), 'east')
    assert.equal(elPlantOf('B-LXJC-01'), 'west')
    assert.equal(elPlantOf('C01-A'), null)
    assert.equal(elPlantOf(''), null)
  })

  it('复制预览: 体积只统计勾选的图片', async () => {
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

  it('复制预览: stat 失败计入 sizeUnknown，已知体积照常累加', async () => {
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

  it('复制预览: 超过 5000 张未知项跳过 stat，但自带 ScannedImage.size 的超大图集零 IO 精确汇总', async () => {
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

  it('体积解析与受限探测: CopyTaskRunner 直通 ScannedImage.size、旧记录缓存复用与共享根熔断', async () => {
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
    const dst = await makeTempDir('qf-dst-known-size-')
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

  it('复制面板: 体积文案', async () => {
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
      '2.00 KB',
    )
  })

  it('复制: 快照带类别，缺省回落 el', async () => {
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

  it('复制互斥: 只按同一扫描任务挡未结束的复制', async () => {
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

  it('复制: 远程源目录全部被清理时直接中止且不建空目录，部分缺失记可读中文', async () => {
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
          size: 100,
        },
        {
          machine: 'M2',
          path: 'M2/b.png',
          absolutePath: '/remote/gone/b.png',
          name: 'b.png',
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

  it('复制: 中途断网连续失败自动暂停（pauseReason=network），恢复网络后点继续无缝续传', async () => {
    let networkDown = false
    let droppedOnce = false
    const copied: string[] = []
    const runner = new CopyTaskRunner({
      scanTaskId: 'scan-net-drop',
      targetDir: '/tmp/target-net-drop',
      params: { machines: ['M1'], layout: 'flat', conflict: 'rename' },
      load: { concurrency: 1, batchSize: 1 },
      images: [1, 2, 3, 4, 5].map((n) => ({
        machine: 'M1',
        path: `M1/${n}.jpg`,
        absolutePath: `/remote/share/${n}.jpg`,
        name: `${n}.jpg`,
        size: 10,
      })),
      emit: () => {},
      fs: {
        dirExists: async () => true,
        mkdir: async () => {},
        copyFile: async (src) => {
          if (src.endsWith('2.jpg') && !droppedOnce) {
            droppedOnce = true
            networkDown = true
          }
          if (networkDown) {
            const err = new Error('network timeout') as NodeJS.ErrnoException
            err.code = 'ETIMEDOUT'
            throw err
          }
          copied.push(src)
        },
        writeFile: async () => {},
        rename: async () => {},
        rm: async () => {},
      },
    })

    runner.start()
    await new Promise((resolve) => setTimeout(resolve, 150))

    const paused = runner.snapshot()
    assert.equal(paused.status, 'paused', `实际 ${paused.status}`)
    assert.equal(paused.pauseReason, 'network')
    assert.equal(paused.progress.copied, 1)
    assert.equal(
      paused.progress.failed,
      0,
      '断网暂存项不应被永久标为失败，应等待恢复后续传',
    )

    // 恢复网络后点击继续：之前因断网挂起的图片全部无缝补完
    networkDown = false
    runner.resume()
    await runner.waitSettled()

    const done = runner.snapshot()
    assert.equal(done.status, 'completed')
    assert.equal(done.pauseReason, null)
    assert.equal(done.progress.copied, 5)
    assert.equal(done.progress.failed, 0)
    assert.equal(copied.length, 5)
  })
})
