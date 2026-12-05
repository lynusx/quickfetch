import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  defaultSettings,
  isAppSettings,
  normalizeAoi,
  normalizeEl,
  normalizeLxt,
  normalizePl,
  normalizeTypeCatalog,
  normalizeTypeGroups,
} from '../../src/main/services/settings'
import { createSettingsStore } from '../../src/main/services/settings/store'
import { createRendererSettingsStore } from '../../src/renderer/features/settings/settingsStore'
import type { AppSettings } from '../../src/shared/ipc'
import { describe, it } from 'vitest'
import { createTempDirFactory } from '../helpers/tempDir'

const makeTempDir = createTempDirFactory()

describe('配置契约', () => {
  it('配置契约: v2 默认形状与四类 categories', async () => {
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

  it('配置契约: 四类 normalize 与 typeCatalog 保留', async () => {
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

  it('配置契约: 类型清单 trim / 去重 / 保序与分组过滤', async () => {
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
})

describe('设置持久化内核', () => {
  interface Shape {
    version: number
    count: number
  }

  const make = async (initial?: string) => {
    const dir = await makeTempDir('qf-settings-store-')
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

  it('设置内核: 缺失回落、update 落盘', async () => {
    const { store } = await make()

    assert.deepEqual(await store.read(), { version: 1, count: 0 })

    const next = await store.update((current) => ({
      ...current,
      count: current.count + 2,
    }))

    assert.equal(next.count, 2)
    assert.equal((await store.read()).count, 2)
  })

  it('设置内核: 损坏 JSON 留档并回落', async () => {
    const { dir, store } = await make('{ not json')

    assert.deepEqual(await store.read(), { version: 1, count: 0 })

    const names = await readdir(dir)
    assert.ok(
      names.some((name) => name.startsWith('settings.json.corrupt-')),
      '损坏文件应留档',
    )
  })

  it('设置内核: 不支持的版本同样留档', async () => {
    const { store } = await make(JSON.stringify({ version: 99, count: 7 }))

    assert.deepEqual(await store.read(), { version: 1, count: 0 })
  })

  it('设置内核: 并发 update 串行，不丢写', async () => {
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

  it('设置内核: flush 等到排队的写入完成', async () => {
    const { store } = await make()

    const pending = store.update(async (current) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return { ...current, count: 1 }
    })

    await store.flush()
    assert.equal((await store.read()).count, 1)

    await pending
  })

  it('设置内核: 清理残留 tmp 但不碰其它文件', async () => {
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

  it('设置内核: subscribe 仅在实际落盘后触发，观察者异常不影响已落盘结果', async () => {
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

  it('渲染端设置 Store: 水合去重、切页短路与交错乐观提交/回滚保护', async () => {
    let readCalls = 0
    const pending: {
      prefReject: ((error: Error) => void) | null
      catalogResolve: ((saved: AppSettings) => void) | null
    } = { prefReject: null, catalogResolve: null }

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
      clearEntryRoot: async () => structuredClone(serverState),
      reprobeShares: async () => structuredClone(serverState),
      setHistoryLimit: async (limit) => {
        if (limit > 900) throw new Error('超出范围')
        serverState.historyLimit = limit
        return structuredClone(serverState)
      },
      setExcelHistoryLimit: async (limit) => {
        serverState.excelHistoryLimit = limit
        return structuredClone(serverState)
      },
      savePreferences: (patch) => {
        if (patch.scale === 125) {
          return new Promise<AppSettings>((_resolve, reject) => {
            pending.prefReject = reject
          })
        }
        serverState.preferences = { ...serverState.preferences, ...patch }
        return Promise.resolve(structuredClone(serverState))
      },
      setTypeCatalog: (category, types) =>
        new Promise<AppSettings>((resolve) => {
          serverState.categories[category].typeCatalog = [...types]
          pending.catalogResolve = () => resolve(structuredClone(serverState))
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

    // 2) 交错乐观修改：第一笔改 appearance='dark' + scale=125（在途），第二笔改 appearance='light'（先完成）
    //    随后第一笔失败回滚：只回滚仍等于补丁值的 scale，绝不把已被用户改成 light 的 appearance 倒退回 system
    const firstSave = useStore
      .getState()
      .savePreferences({ appearance: 'dark', scale: 125 })
    assert.equal(useStore.getState().settings?.preferences.appearance, 'dark')
    assert.equal(useStore.getState().settings?.preferences.scale, 125)

    await useStore.getState().savePreferences({ appearance: 'light' })
    assert.equal(useStore.getState().settings?.preferences.appearance, 'light')

    pending.prefReject?.(new Error('模拟写盘失败'))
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
    pending.catalogResolve?.(serverState)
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
})
