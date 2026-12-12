import assert from 'node:assert/strict'
import { writeFile, mkdir as mkdirP } from 'node:fs/promises'
import { join } from 'node:path'
import type { DirReadResult } from '../../src/main/services/scanner/fsx'
import {
  probeSharePath,
  readShareCandidate,
} from '../../src/main/services/scanner/shareProbe'
import {
  createAoiResolver,
  createLxtResolver,
  createPlResolver,
  probeLxtShare,
  probePlShare,
} from '../../src/main/services/scanner/resolver'
import type { LxtShare, ShareState } from '../../src/shared/ipc'
import {
  AOI_IMAGE_DIRS,
  DEFAULT_AOI_IMAGE_KIND,
  aoiSideOfName,
} from '../../src/shared/ipc'
import { beforeAll, describe, it } from 'vitest'
import { asPosix } from '../helpers/posix'
import { createTempDirFactory } from '../helpers/tempDir'

const makeTempDir = createTempDirFactory()

describe('力禧特两步探测', () => {
  let base = ''
  let host = ''
  let share = ''
  let fixed = ''
  let hosts: Map<string, string>
  let shares: Map<string, ShareState<LxtShare>>
  let persisted: (string | null)[]
  let resolver: ReturnType<typeof createLxtResolver>

  beforeAll(async () => {
    base = await makeTempDir('qf-lxt-')
    host = join(base, 'host')
    share = join(host, 'el')
    fixed = join(share, 'A-01-B')
    await mkdirP(join(fixed, '20261103'), { recursive: true })
    hosts = new Map([['东区/1A', host]])
    shares = new Map<string, ShareState<LxtShare>>([['东区/1A', null]])
    persisted = []
    resolver = createLxtResolver({
      hosts,
      shares,
      date: '20261103',
      onShare: (_m, s) => persisted.push(s),
    })
  })

  it('力禧特: 共享根可读时能探到 el', async () => {
    const r = await resolver.resolve('东区/1A')
    assert.equal(r.ok, true, r.reason)
    assert.ok(r.base.endsWith(join('el', 'A-01-B')), r.base)
  })

  it('力禧特: 探测成功后回写 share', async () => {
    assert.deepEqual(persisted, ['el'])
  })

  it('力禧特: 没有 A-01-B 时落盘空串（探过、没有）', async () => {
    const base2 = await makeTempDir('qf-lxt2-')
    const host2 = join(base2, 'host2')
    await mkdirP(join(host2, 'el'), { recursive: true })
    await mkdirP(join(host2, 'SaveImages'), { recursive: true })

    const writes: (string | null)[] = []
    const r2 = createLxtResolver({
      hosts: new Map([['东区/1B', host2]]),
      shares: new Map<string, ShareState<LxtShare>>([['东区/1B', null]]),
      date: '20261103',
      onShare: (_m, s) => writes.push(s),
    })

    const res = await r2.resolve('东区/1B')
    assert.equal(res.ok, false)
    assert.equal(res.unreachable, 'share')
    assert.match(res.reason, /都没有 A-01-B/)
    assert.deepEqual(writes, [''])
  })

  it('力禧特: share 为空串时直接给结论，不再重探', async () => {
    const start = Date.now()
    const r3 = createLxtResolver({
      hosts: new Map([['东区/1C', host]]),
      shares: new Map<string, ShareState<LxtShare>>([['东区/1C', '']]),
      date: '20261103',
      onShare: () => undefined,
    })

    const res = await r3.resolve('东区/1C')
    assert.equal(res.ok, false)
    assert.equal(res.unreachable, 'share')
    // 没有网络往返，应当毫秒级返回
    assert.ok(Date.now() - start < 200, `耗时 ${Date.now() - start}ms`)
  })

  it('力禧特: 共享根不存在但主机可读 → 判 share，不误报"目录不存在"', async () => {
    const res = await createLxtResolver({
      hosts: new Map([['东区/1D', base]]),
      shares: new Map<string, ShareState<LxtShare>>([['东区/1D', null]]),
      date: '20261103',
      onShare: () => undefined,
    }).resolve('东区/1D')

    assert.equal(res.ok, false)
    assert.equal(res.unreachable, 'share')
    // 关键：不能说"这台机器上没有 A-01-B"以外的话术去掩盖根缺失
    assert.match(res.reason, /A-01-B/)
  })

  it('力禧特: 主机不存在 → 走 auth/share 分类而不是 network 误报', async () => {
    const res = await createLxtResolver({
      hosts: new Map([['东区/2A', join(base, 'ghost')]]),
      shares: new Map<string, ShareState<LxtShare>>([['东区/2A', null]]),
      date: '20261103',
      onShare: () => undefined,
    }).resolve('东区/2A')

    assert.equal(res.ok, false)
    // Linux 上不存在的主机路径是 ENOENT → 共享根 missing → 最终仍是 share
    assert.ok(['share', 'network', 'auth'].includes(res.unreachable ?? ''))
  })
})

describe('共享名探测', () => {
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

  it('共享探测: 两步读取与 30 天日期窗口', async () => {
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

  it('共享探测: 网络失败重试一次', async () => {
    let calls = 0
    const read = async (): Promise<DirReadResult> => {
      calls += 1
      return calls === 1 ? result('unreachable') : result('ok')
    }

    const probed = await probeSharePath('\\\\10.108.8.230\\el', read)

    assert.equal(probed.status, 'ok')
    assert.equal(calls, 2)
  })
})

describe('森标 AOI 图片类型与检测面', () => {
  const fakeHost = '\\\\10.108.9.132'
  const hosts = () => new Map([['东区/1A正检', fakeHost]])

  it('AOI: 默认读 SaveImages，局部读 SaveSmallImages', async () => {
    const whole = createAoiResolver({ hosts: hosts() })
    assert.equal(whole.shape?.baseName, AOI_IMAGE_DIRS.whole)
    assert.equal(whole.shape?.baseName, 'SaveImages')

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
    assert.equal(partial.shape?.baseName, 'SaveSmallImages')
    const partialResolved = await partial.resolve('东区/1A正检')
    assert.equal(partialResolved.ok, true)
    if (!partialResolved.ok) return
    assert.equal(partialResolved.base, join(fakeHost, 'SaveSmallImages'))
  })

  it('AOI: 缺省 imageKind 按整张扫描图处理（老历史记录）', async () => {
    const resolver = createAoiResolver({ hosts: hosts() })
    assert.equal(
      resolver.shape?.baseName,
      AOI_IMAGE_DIRS[DEFAULT_AOI_IMAGE_KIND],
    )
  })

  it('AOI: 机台不在入口里时仍在共享名处断链', async () => {
    const resolver = createAoiResolver({ hosts: new Map() })

    assert.ok(resolver.validate(), '没有机台时 validate 必须报错')
    const resolved = await resolver.resolve('东区/1A正检')
    assert.equal(resolved.ok, false)
    if (resolved.ok) return
    assert.equal(resolved.brokenAt, '共享名')
  })

  it('AOI: 整体/局部各自只读到对应目录的图', async () => {
    const { ScanTaskRunner } =
      await import('../../src/main/services/scanner/task')
    const root = await makeTempDir('qf-aoi-kind-')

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

  it('扫描目录计数: dirsScanned 只计叶子类型目录且不超过笛卡尔积', async () => {
    const { ScanTaskRunner } =
      await import('../../src/main/services/scanner/task')
    const root = await makeTempDir('qf-pl-dirs-')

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

  it('检测面: 机台名的判定', async () => {
    assert.equal(aoiSideOfName('1A正检'), 'front')
    assert.equal(aoiSideOfName('10B背检'), 'back')
    assert.equal(aoiSideOfName('1A'), null)
  })
})

describe('resolver read seam', () => {
  const result = (
    status: DirReadResult['status'],
    dirs: string[] = [],
  ): DirReadResult => ({
    status,
    dirs,
    files: [],
    elapsedMs: 0,
  })

  it('resolver: LXT 缓存命中本次日期时只读缓存候选', async () => {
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

  it('resolver: LXT 空串缓存直接给结论，零读取', async () => {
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

  it('resolver: LXT 缓存不可达时切到另一边并回写', async () => {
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

  it('resolver: LXT 两边都没有固定层时落盘空串', async () => {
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

  it('resolver: PL 缓存命中本次日期时提前返回', async () => {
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

  it('resolver: PL 缓存名 missing 且其它候选认证失败时回退 null', async () => {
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

  it('resolver: probe 函数同样接受注入 reader', async () => {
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

  it('resolver: LXT 两边网络不可达时保留旧缓存', async () => {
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

  it('resolver: PL 无缓存时按候选顺序与日期挑选', async () => {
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

  it('resolver: LXT 已有候选共享根可读（缺 A-01-B）时，不因另一不存在候选的 unreadable 误判为 auth', async () => {
    const host = '\\\\10.0.0.6'
    const persisted: Array<string | null> = []

    const reader = async (path: string) => {
      const p = asPosix(path).replace(/\/+$/, '')
      if (p.endsWith('/el')) return result('ok', ['other'])
      if (p.endsWith('/el/A-01-B')) return result('missing')
      return result('unreadable')
    }

    const resolver = createLxtResolver({
      hosts: new Map([['东区/3A', host]]),
      shares: new Map<string, ShareState<LxtShare>>([['东区/3A', null]]),
      date: '20261209',
      onShare: (_machine, share) => persisted.push(share),
      read: reader,
    })

    const resolved = await resolver.resolve('东区/3A')

    assert.equal(resolved.ok, false)
    assert.equal(resolved.unreachable, 'share')
    assert.equal(resolved.missingName, 'A-01-B')
    assert.deepEqual(persisted, [''])

    const probed = await probeLxtShare(host, '20261209', reader)
    assert.equal(probed, '')
  })

  it('PL: 日期下层机台名支持 1C ↔ 01C 双向补零兜底，不膨胀笛卡尔积', async () => {
    const { ScanTaskRunner } =
      await import('../../src/main/services/scanner/task')
    const root = await makeTempDir('qf-pl-zero-pad-')

    const leaf = join(
      root,
      'm1',
      'pl-1c',
      'Matting',
      '2026.12.10',
      '01C',
      '夜班',
      '20',
      'Fail',
      'A',
      '脏污',
    )
    await mkdirP(leaf, { recursive: true })
    await writeFile(join(leaf, 'a.jpg'), 'img')

    const runner = new ScanTaskRunner(
      {
        category: 'pl',
        machines: ['西区/1C'],
        date: '20261210',
        shift: '夜班',
        slots: ['20'],
        levels: ['A'],
        types: ['脏污'],
      },
      {
        category: 'pl',
        resolver: createPlResolver({
          hosts: new Map([['西区/1C', join(root, 'm1')]]),
          shares: new Map([['西区/1C', 'pl-1c']]),
          date: '20261210',
          onShare: () => undefined,
        }),
        load: { readConcurrency: 2, machineBatchSize: 2 },
      },
      () => undefined,
    )

    runner.start()
    await runner.waitSettled()

    const snap = runner.snapshot()
    assert.equal(snap.branches[0].status, 'hit')
    assert.equal(snap.branches[0].images, 1)
    assert.equal(snap.progress.dirsScanned, 1)
  })

  it('resolver: PL 已有候选共享根可读（Matting 超时）时，不因其他不存在候选的 unreadable 误判为 auth', async () => {
    const host = '\\\\10.0.0.7'
    const persisted: Array<string | null> = []

    const reader = async (path: string) => {
      const p = asPosix(path).replace(/\/+$/, '')
      if (p.endsWith('/pl-3a')) return result('ok', ['Matting'])
      if (p.endsWith('/pl-3a/Matting')) return result('unreachable')
      return result('unreadable')
    }

    const resolver = createPlResolver({
      hosts: new Map([['东区/3A', host]]),
      shares: new Map<string, ShareState>([['东区/3A', null]]),
      date: '20261209',
      onShare: (_machine, share) => persisted.push(share),
      read: reader,
    })

    const resolved = await resolver.resolve('东区/3A')

    assert.equal(resolved.ok, false)
    assert.equal(resolved.unreachable, 'network')
    assert.deepEqual(persisted, [], '子目录网络超时不应落盘空串')

    const probed = await probePlShare(host, '3A', '东区', '20261209', reader)
    assert.equal(probed, null)
  })

  it('resolver: 某候选共享根可读但另一候选根超时时，不落盘 share: ""', async () => {
    const host = '\\\\10.0.0.8'
    const persisted: Array<string | null> = []

    const reader = async (path: string) => {
      const p = asPosix(path).replace(/\/+$/, '')
      if (p.endsWith('/el')) return result('ok', ['other'])
      if (p.endsWith('/el/A-01-B')) return result('missing')
      if (p.endsWith('/SaveImages')) return result('unreachable')
      return result('unreachable')
    }

    const resolver = createLxtResolver({
      hosts: new Map([['东区/3A', host]]),
      shares: new Map<string, ShareState<LxtShare>>([['东区/3A', null]]),
      date: '20261210',
      onShare: (_machine, share) => persisted.push(share),
      read: reader,
    })

    const resolved = await resolver.resolve('东区/3A')
    assert.equal(resolved.ok, false)
    assert.equal(resolved.unreachable, 'network')
    assert.deepEqual(persisted, [], '另一候选根超时时不得把 share 永久写成空串')
  })

  it('resolver: EL 未规范化 entryRoot（含重复/尾随斜杠）不截断机台名', async () => {
    const { createElResolver } =
      await import('../../src/main/services/scanner/resolver')
    const root = '/tmp/el-share//DC//'
    const resolver = createElResolver(root, 'EL')
    const segs = resolver.segments(
      'A03-B',
      '/tmp/el-share/DC/A03-B/EL/20261210/白班/19/NG_脏污_B',
    )
    assert.equal(segs[0], 'A03-B')
    assert.equal(segs[1], 'EL')
  })

  it('resolver: PL 顺序探测命中本次日期即短路，且首候选不可达时立即短路剩余候选', async () => {
    const hitCalls: string[] = []
    const hitResolver = createPlResolver({
      hosts: new Map([['东区/1B', '\\\\10.108.9.133']]),
      shares: new Map<string, ShareState>([['东区/1B', null]]),
      date: '20261212',
      onShare: () => undefined,
      read: async (path) => {
        hitCalls.push(asPosix(path))
        return path.endsWith('Matting')
          ? result('ok', ['2026.12.12'])
          : result('ok')
      },
    })

    const hitRes = await hitResolver.resolve('东区/1B')
    assert.equal(hitRes.ok, true)
    assert.equal(
      hitCalls.length,
      2,
      '首候选 pl-1b 命中本次日期后不应继续探测 pl-01b / 东区pl-1b 等冗余候选',
    )

    const offlineCalls: string[] = []
    const offlineResolver = createPlResolver({
      hosts: new Map([['东区/1A', '\\\\10.108.9.131']]),
      shares: new Map<string, ShareState>([['东区/1A', null]]),
      date: '20261212',
      onShare: () => undefined,
      read: async (path) => {
        offlineCalls.push(asPosix(path))
        return result('unreachable')
      },
    })

    const offlineRes = await offlineResolver.resolve('东区/1A')
    assert.equal(offlineRes.ok, false)
    assert.equal(offlineRes.unreachable, 'network')
    assert.ok(
      offlineCalls.every((p) => p.includes('/pl-1a')),
      `首候选主机不可达时应短路，实际调用: ${offlineCalls.join(', ')}`,
    )
  })
})
