import assert from 'node:assert/strict'
import { writeFile, mkdir as mkdirP } from 'node:fs/promises'
import { join } from 'node:path'
import {
  createAoiResolver,
  createElResolver,
  createPlResolver,
} from '../../src/main/services/scanner/resolver'
import { createBreaker } from '../../src/main/services/scanner/breaker'
import { createTaskArchive } from '../../src/main/services/scanner/archive'
import { createScanLedger } from '../../src/main/services/scanner/ledger'
import type { ScanTask } from '../../src/shared/ipc'
import type { MachineResolver } from '../../src/main/services/scanner/resolver'
import type { ScanCategory, ScanTaskParams } from '../../src/shared/ipc'
import { ScanTaskRunner } from '../../src/main/services/scanner/task'
import { describe, it } from 'vitest'
import { createTempDirFactory } from '../helpers/tempDir'

const makeTempDir = createTempDirFactory()

describe('扫描任务端到端', () => {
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

  it('扫描: 类型目录存在但没图片 → 文案是「没有图片文件」而非「没有所选类型」', async () => {
    const root = await makeTempDir('sc-aoi-')
    const shiftDir = join(root, '20261103', '20.5')
    // 色斑B- 存在但是空的
    await mkdirP(join(shiftDir, '色斑B-'), { recursive: true })
    // 色差B- 有图
    await mkdirP(join(shiftDir, '色差B-'), { recursive: true })
    await writeFile(join(shiftDir, '色差B-', 'a.jpg'), 'x')

    const resolver = {
      category: 'aoi' as const,
      shape: {
        shiftDir: (sh: string) => (sh === '白班' ? '8.5' : '20.5'),
        hasSlots: false,
        baseBrokenAt: '共享名' as const,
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

  it('扫描: 所有类型都没图片时明确说「没有图片文件」', async () => {
    const root = await makeTempDir('sc-aoi2-')
    const shiftDir = join(root, '20261103', '20.5')
    await mkdirP(join(shiftDir, '色斑B-'), { recursive: true })

    const resolver = {
      category: 'aoi' as const,
      shape: {
        shiftDir: () => '20.5',
        hasSlots: false,
        baseBrokenAt: '共享名' as const,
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

  it('扫描: 类型真的不存在时才说「没有所选类型」', async () => {
    const root = await makeTempDir('sc-aoi3-')
    const shiftDir = join(root, '20261103', '20.5')
    await mkdirP(join(shiftDir, '色差B-'), { recursive: true })

    const resolver = {
      category: 'aoi' as const,
      shape: {
        shiftDir: () => '20.5',
        hasSlots: false,
        baseBrokenAt: '共享名' as const,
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

  it('扫描: 有时段路径所选类型全不存在时，不误报「没有图片文件」', async () => {
    const root = await makeTempDir('sc-slot-')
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

  it('扫描: 日期目录缺失时写入 missingName', async () => {
    const root = await makeTempDir('sc-missing-date-')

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

  it('状态文案: 短文案与图片列映射', async () => {
    const { branchSummary, emptyReasonOf } =
      await import('../../src/renderer/features/scan/components/scanStatus')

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
      { statusText: '无所选不良类型', imagesText: '0 张' },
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
      { statusText: '无所选不良类型', imagesText: '0 张' },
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

  it('探测: 利珀不再枚举 \\\\IP 根，力禧特空结论落为字符串', async () => {
    const { probeLxtShare, probePlShare } =
      await import('../../src/main/services/scanner/resolver')

    // 力禧特：共享根可读，但两边都没有 A-01-B → ''（探过、没有）
    const lxtHost = await makeTempDir('sc-lxt-probe-')
    await mkdirP(join(lxtHost, 'el'), { recursive: true })
    await mkdirP(join(lxtHost, 'SaveImages'), { recursive: true })
    assert.equal(await probeLxtShare(lxtHost, '20261103'), '')

    // 利珀：只有根枚举才可能命中的目录（6a-old），新实现不应再读 \\IP 根
    const plHost = await makeTempDir('sc-pl-probe-')
    await mkdirP(join(plHost, '6a-old', 'Matting', '2026.11.03'), {
      recursive: true,
    })
    assert.equal(await probePlShare(plHost, '6A', '东区', '20261103'), '')
  })
})

describe('断网熔断与阶段判定', () => {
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
    const root = await makeTempDir('sc-breaker-')
    for (const machine of machines) {
      const shiftDir = join(root, machine.replace('/', '_'), '20261103', '20.5')
      await mkdirP(join(shiftDir, '色斑B-'), { recursive: true })
      await writeFile(join(shiftDir, '色斑B-', 'a.bmp'), 'x')
    }
    return root
  }

  it('熔断: 阈值边界（4→8→12 阶梯、连通清零、暂停不重入）', async () => {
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

    // 初始阈值 4：连续 3 台不可达不暂停，第 4 台触发暂停
    const first = fresh()
    assert.equal(first.breaker.stats().threshold, 4)
    for (let i = 0; i < 3; i += 1) first.breaker.sampleMachine(false)
    assert.equal(first.state.pauses, 0)
    first.breaker.sampleMachine(false)
    assert.equal(first.state.pauses, 1)

    // 暂停之后不再重复触发
    first.state.running = false
    first.breaker.sampleMachine(false)
    assert.equal(first.state.pauses, 1)

    // 断网暂停后手动继续：阈值推进 4 → 8 → 12（封顶 12）
    first.state.running = true
    first.breaker.reset({ afterNetworkPause: true })
    assert.equal(first.breaker.stats().threshold, 8)
    assert.equal(first.breaker.stats().unreachableMachineStreak, 0)

    // 中途任意连通响应（sampleMachine(true) 或 sampleRead(false)）立即清零连续计数，但保留已放宽阈值 8
    for (let i = 0; i < 5; i += 1) first.breaker.sampleMachine(false)
    assert.equal(first.state.pauses, 1)
    first.breaker.sampleMachine(true)
    assert.equal(first.breaker.stats().unreachableMachineStreak, 0)
    assert.equal(first.breaker.stats().threshold, 8)

    for (let i = 0; i < 6; i += 1) first.breaker.sampleMachine(false)
    first.breaker.sampleRead(false)
    assert.equal(first.breaker.stats().unreachableMachineStreak, 0)

    // 连续 8 台不可达才再次触发暂停
    for (let i = 0; i < 7; i += 1) first.breaker.sampleMachine(false)
    assert.equal(first.state.pauses, 1)
    first.breaker.sampleMachine(false)
    assert.equal(first.state.pauses, 2)

    // 再次继续推进到 12，封顶不再增长
    first.breaker.reset({ afterNetworkPause: true })
    assert.equal(first.breaker.stats().threshold, 12)
    for (let i = 0; i < 11; i += 1) first.breaker.sampleMachine(false)
    assert.equal(first.state.pauses, 2)
    first.breaker.sampleMachine(false)
    assert.equal(first.state.pauses, 3)

    first.breaker.reset({ afterNetworkPause: true })
    assert.equal(first.breaker.stats().threshold, 12, '阶梯阈值应封顶 12')
  })

  it('熔断: 中途出现未认证/缺目录/可访问时重新计数，不误判成断网暂停', async () => {
    const machines = Array.from({ length: 9 }, (_, i) => `东区/${i}A正检`)
    // 除第 7 台缺日期目录外，其余建好目录
    const root = await buildRoot(machines.filter((_, i) => i !== 7))
    // 连续 3 台不通 → 1 台未认证（清零） → 连续 3 台不通 → 1 台目录不存在（清零） → 1 台出图
    const states: Array<'ok' | 'unreachable' | 'missing' | 'auth'> = [
      'unreachable',
      'unreachable',
      'unreachable',
      'auth',
      'unreachable',
      'unreachable',
      'unreachable',
      'missing',
      'ok',
    ]
    const plan = new Map<string, 'ok' | 'unreachable' | 'missing' | 'auth'>(
      machines.map((machine, index) => [machine, states[index]]),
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
        load: { readConcurrency: 1, machineBatchSize: 1 },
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

  it('熔断: 一批只有 4 台时整批不通也能立刻暂停', async () => {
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

  it('熔断: 默认 2 台批次下连续 4 台不可达触发暂停，继续后按 4 → 8 → 12 递进', async () => {
    const machines = Array.from({ length: 16 }, (_, i) => `东区/${i + 1}A终检`)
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
    await new Promise((resolve) => setTimeout(resolve, 250))

    // 第 1 次暂停：连续 4 台不可达
    const firstPause = runner.snapshot()
    assert.equal(firstPause.status, 'paused', `实际 ${firstPause.status}`)
    assert.equal(firstPause.pauseReason, 'network')
    assert.equal(
      firstPause.branches.filter((b) => b.status === 'unreachable').length,
      4,
    )

    // 第 1 次继续：阈值放宽到 8，累计到第 12 台才再次暂停
    runner.resume()
    await new Promise((resolve) => setTimeout(resolve, 250))
    const secondPause = runner.snapshot()
    assert.equal(secondPause.status, 'paused', `实际 ${secondPause.status}`)
    assert.equal(secondPause.pauseReason, 'network')
    assert.equal(
      secondPause.branches.filter((b) => b.status === 'unreachable').length,
      12,
    )

    // 第 2 次继续：阈值放宽到 12，剩余 4 台不再暂停直接跑完
    runner.resume()
    await runner.waitSettled()
    assert.equal(runner.snapshot().status, 'completed')
  })

  it('熔断: 未认证机台不会触发断网暂停', async () => {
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

  it('熔断: 整片不可达时仍然会暂停，提示连 JA-PDA', async () => {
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

  it('进度: 断链机台也算做完，阶段不会一直挂在"探测目录"', async () => {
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
})

describe('结果归档', () => {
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
    const root = await makeTempDir('qf-archive-')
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

  it('归档: 正常终态只写一次', async () => {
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

  it('归档: 未终态不落盘', async () => {
    const { archive } = await setup()

    assert.equal(
      await archive.settle(task('running', 'running'), [image(0)]),
      false,
    )
    assert.equal((await archive.list()).length, 0)
  })

  it('归档: 中断快照可被正常终态覆盖', async () => {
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

  it('归档: live 任务优先，结束后回落到记录', async () => {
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

  it('归档: 落盘后按保留条数裁剪', async () => {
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
})

describe('扫描进度账本', () => {
  it('单机台账本: 均分权重、动态阶段与 ETA 永不倒退', async () => {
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

  it('ScanTaskRunner + ScanFs: 多批次百分比单调递增且 stat 失败不阻塞收图', async () => {
    const { ScanTaskRunner } =
      await import('../../src/main/services/scanner/task')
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

  it('ScanTaskRunner + ScanFs: 断网熔断自动暂停，恢复网络后 resume 完成扫描', async () => {
    const { ScanTaskRunner } =
      await import('../../src/main/services/scanner/task')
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

  it('ScanTaskRunner + ScanFs: 忽略大小写匹配不良类型与利珀PL 缺陷等级，且缺机台名时报错指向机台名目录', async () => {
    const plHost = '\\\\10.0.0.8'
    const plBase = join(plHost, 'pl-3c', 'Matting')
    const plTree = new Map<string, { dirs: string[]; files: string[] }>([
      [join(plHost, 'pl-3c'), { dirs: ['Matting'], files: [] }],
      [plBase, { dirs: ['2026.12.09'], files: [] }],
      [join(plBase, '2026.12.09', '3C'), { dirs: ['白班'], files: [] }],
      [join(plBase, '2026.12.09', '3C', '白班'), { dirs: ['08'], files: [] }],
      [
        join(plBase, '2026.12.09', '3C', '白班', '08'),
        { dirs: ['Fail'], files: [] },
      ],
      [
        join(plBase, '2026.12.09', '3C', '白班', '08', 'Fail'),
        { dirs: ['b'], files: [] },
      ],
      [
        join(plBase, '2026.12.09', '3C', '白班', '08', 'Fail', 'b'),
        { dirs: ['NG_脏污_B'], files: [] },
      ],
      [
        join(
          plBase,
          '2026.12.09',
          '3C',
          '白班',
          '08',
          'Fail',
          'b',
          'NG_脏污_B',
        ),
        { dirs: [], files: ['sample.PNG'] },
      ],
    ])

    const plMissingHost = '\\\\10.0.0.9'
    const plMissingBase = join(plMissingHost, 'pl-1c', 'Matting')
    plTree.set(join(plMissingHost, 'pl-1c'), { dirs: ['Matting'], files: [] })
    plTree.set(plMissingBase, { dirs: ['2026.12.09'], files: [] })

    const fakePlRead = async (path: string) => {
      const entry = plTree.get(path)
      return entry
        ? {
            status: 'ok' as const,
            dirs: entry.dirs,
            files: entry.files,
            elapsedMs: 1,
          }
        : { status: 'missing' as const, dirs: [], files: [], elapsedMs: 1 }
    }

    const plRunner = new ScanTaskRunner(
      {
        category: 'pl',
        machines: ['西区/3C', '西区/1C'],
        date: '20261209',
        shift: '白班',
        slots: ['08'],
        levels: ['B'],
        types: ['ng_脏污_b'],
      },
      {
        category: 'pl',
        resolver: createPlResolver({
          hosts: new Map([
            ['西区/3C', plHost],
            ['西区/1C', plMissingHost],
          ]),
          shares: new Map([
            ['西区/3C', 'pl-3c'],
            ['西区/1C', 'pl-1c'],
          ]),
          date: '20261209',
          onShare: () => undefined,
          read: fakePlRead,
        }),
        load: { readConcurrency: 2, machineBatchSize: 2 },
        fs: {
          readDir: fakePlRead,
          statFile: async () => ({ size: 128, mtimeMs: 1 }),
        },
      },
      () => undefined,
    )

    plRunner.start()
    await plRunner.waitSettled()

    const plSnap = plRunner.snapshot()
    assert.equal(plSnap.status, 'completed')
    assert.equal(
      plSnap.totalImages,
      1,
      '小写等级 b 与大写目录 NG_脏污_B 均应命中',
    )

    const missingBranch = plSnap.branches.find((b) => b.machine === '西区/1C')
    assert.equal(missingBranch?.brokenAt, '机台名')
    assert.match(
      missingBranch?.message ?? '',
      /2026\.12\.09\/1C/,
      '缺机台名目录时报错路径应包含机台名 1C 而非父日期目录',
    )

    // 无时段层（森标 AOI）同样忽略不良类型大小写
    const aoiHost = '\\\\10.0.0.10'
    const aoiBase = join(aoiHost, 'SaveImages')
    const aoiTree = new Map<string, { dirs: string[]; files: string[] }>([
      [aoiBase, { dirs: ['20261209'], files: [] }],
      [join(aoiBase, '20261209'), { dirs: ['20.5'], files: [] }],
      [join(aoiBase, '20261209', '20.5'), { dirs: ['脏污B-'], files: [] }],
      [
        join(aoiBase, '20261209', '20.5', '脏污B-'),
        { dirs: [], files: ['a.bmp'] },
      ],
    ])
    const fakeAoiRead = async (path: string) => {
      const entry = aoiTree.get(path)
      return entry
        ? {
            status: 'ok' as const,
            dirs: entry.dirs,
            files: entry.files,
            elapsedMs: 1,
          }
        : { status: 'missing' as const, dirs: [], files: [], elapsedMs: 1 }
    }

    const aoiRunner = new ScanTaskRunner(
      {
        category: 'aoi',
        machines: ['西区/3A正检'],
        date: '20261209',
        shift: '夜班',
        slots: [],
        types: ['脏污b-'],
      },
      {
        category: 'aoi',
        resolver: createAoiResolver({
          hosts: new Map([['西区/3A正检', aoiHost]]),
        }),
        load: { readConcurrency: 2, machineBatchSize: 2 },
        fs: {
          readDir: fakeAoiRead,
          statFile: async () => ({ size: 256, mtimeMs: 1 }),
        },
      },
      () => undefined,
    )

    aoiRunner.start()
    await aoiRunner.waitSettled()

    const aoiSnap = aoiRunner.snapshot()
    assert.equal(aoiSnap.status, 'completed')
    assert.equal(aoiSnap.totalImages, 1)
  })
})
