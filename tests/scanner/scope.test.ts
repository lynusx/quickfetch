import assert from 'node:assert/strict'
import { defaultSettings } from '../../src/main/services/settings'
import { elPickableMachines } from '../../src/renderer/features/scan/components/plant-machine-model'
import { decideSignatureChange } from '../../src/renderer/features/scan/sessionTransitions'
import {
  SCAN_CATEGORIES,
  SCAN_CATEGORY_META,
} from '../../src/shared/scanCategories'
import { createScanScope } from '../../src/renderer/features/scan/scanScope'
import {
  deriveScanTaskView,
  elapsedLabel,
} from '../../src/renderer/features/scan/scanReadModel'
import { formatEta } from '../../src/renderer/utils/common'
import type {
  ScanCategory,
  ScanHistoryItem,
  ScanTask,
  ScanTaskParams,
} from '../../src/shared/ipc'
import { describe, it } from 'vitest'

describe('扫描页参数派生', () => {
  it('类别 descriptor: 清单穷尽且默认配置形状一致', async () => {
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

  it('会话时序: 指纹变化只在用户改范围时清结果', async () => {
    assert.equal(decideSignatureChange(null, 'a', 'completed'), 'adopt')
    assert.equal(decideSignatureChange('a', 'a', 'completed'), 'ignore')

    assert.equal(decideSignatureChange('a', 'b', 'completed'), 'reset')
    assert.equal(decideSignatureChange('a', 'b', 'interrupted'), 'reset')
    assert.equal(decideSignatureChange('a', 'b', 'running'), 'adopt')
    assert.equal(decideSignatureChange('a', 'b', null), 'adopt')

    assert.equal(decideSignatureChange('b', 'b', 'completed'), 'ignore')
  })

  it('EL picker: 机台映射保持纯机台名', async () => {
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
})

describe('扫描范围', () => {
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

  it('Scan Scope: 四类默认播种（日期/班次/补零时段/等级/排除 LX 机台）', async () => {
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

  it('Scan Scope: 用户切班次重播时段，跨班次恢复历史绝不清空时段或漂移指纹', async () => {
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

  it('Scan Scope: TreeSelect 跨厂区自动切换、AOI 同厂区正背检自由混选并排除 LX', async () => {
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

  it('Scan Scope: TreeSelect 班次/时段跨班次自动切换、自然排序与分组勾选', async () => {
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

  it('Scan Scope: 历史回填、过期机台/类型裁剪、持久化与摘要派生', async () => {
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

  it('Scan Scope: settings 异步到达后准确恢复上次选中的不良类型，并尊重用户手动清空', async () => {
    const settings = makeSettings()
    settings.categories.pl.typeCatalog = ['脏污', '划伤', '漏光']
    settings.preferences.scanSelectedTypes.pl = ['脏污', '已删除类型']

    // 模拟重启挂载：settings 尚未加载完成时 reconcile(null)，此时 types 仍是 []
    const pl = createScanScope('pl', { now: dayClock })
    pl.reconcile(null)
    assert.deepEqual(pl.getState().types, [])

    // settings 加载完成后首次 reconcile(settings)：回填上次记忆并过滤已删类型
    pl.reconcile(settings)
    assert.deepEqual(pl.getState().types, ['脏污'])

    // 用户手动清空后再次 reconcile(settings)：不得被旧配置重新填回
    pl.setTypes([])
    pl.reconcile(settings)
    assert.deepEqual(pl.getState().types, [])
  })
})

describe('扫描展示模型', () => {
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

  it('展示模型: 统计、分组与每行摘要', async () => {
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

  it('展示模型: 空任务与终态文案', async () => {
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
})
