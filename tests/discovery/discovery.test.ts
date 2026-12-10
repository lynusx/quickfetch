import assert from 'node:assert/strict'
import { writeFile, mkdir as mkdirP } from 'node:fs/promises'
import { join } from 'node:path'
import {
  createCategoryEntryActions,
  defaultSettings,
  isAppSettings,
  normalizeSettings,
} from '../../src/main/services/settings'
import { createSettingsStore } from '../../src/main/services/settings/store'
import { prepareScanTask } from '../../src/main/services/scanner/workspace'
import { ENTRY_DESCRIPTORS } from '../../src/main/services/discovery/categories'
import { ScanTaskRunner } from '../../src/main/services/scanner/task'
import { IMAGE_EXTENSIONS, isImageFile } from '../../src/shared/imageExtensions'
import type { AppSettings } from '../../src/shared/ipc'
import { describe, it } from 'vitest'
import { createTempDirFactory } from '../helpers/tempDir'

const makeTempDir = createTempDirFactory()

describe('入口类别装配', () => {
  it('入口类别: 描述表覆盖 lxt / pl / aoi', async () => {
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

  it('入口识别: 合并统计新增 / 移除 / 地址变化', async () => {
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

  it('统一入口动作与共享批量落盘: 46 台 reprobeShares 只触发 1 次写盘', async () => {
    const dir = await makeTempDir('qf-entry-actions-')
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

  it('扫描任务装配: 四类统一校验、单厂区拦截、过期机台剔除与 AOI 归一化', async () => {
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
})

describe('图片扩展名', () => {
  it('图片: .bmp 算图片（森标 AOI 原生格式）', async () => {
    assert.equal(isImageFile('A02_20261103.bmp'), true)
    assert.equal(isImageFile('A02.BMP'), true, '大写扩展名也要认')
    assert.equal(IMAGE_EXTENSIONS.has('.bmp'), true)
  })

  it('图片: 支持清单覆盖 MDN 常见位图格式', async () => {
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

  it('图片: 原有格式与非常规名仍按原规则', async () => {
    for (const name of ['a.png', 'a.jpg', 'a.jpeg', 'a.webp', 'a.gif']) {
      assert.equal(isImageFile(name), true, name)
    }
    assert.equal(isImageFile('a.tar.gz'), false)
    assert.equal(isImageFile('readme'), false)
    assert.equal(isImageFile('.bmp'), false, '只有扩展名不算文件')
    assert.equal(isImageFile('a.txt'), false)
    assert.equal(isImageFile('a.bmp.tmp'), false)
  })

  it('扫描: AOI 类型目录里只有 .bmp 时能出图（真机 0 张的根因）', async () => {
    const root = await makeTempDir('sc-bmp-')
    const shiftDir = join(root, '20261103', '20.5')
    await mkdirP(join(shiftDir, '色斑B-'), { recursive: true })
    await writeFile(join(shiftDir, '色斑B-', 'A02_1.bmp'), 'x')
    await writeFile(join(shiftDir, '色斑B-', 'A02_2.BMP'), 'x')
    // 同目录里的非图片文件不应被当成图
    await writeFile(join(shiftDir, '色斑B-', 'note.txt'), 'x')

    const resolver = {
      category: 'aoi' as const,
      shape: {
        shiftDir: () => '20.5',
        hasSlots: false,
        baseBrokenAt: '共享名' as const,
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
})
