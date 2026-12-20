import assert from 'node:assert/strict'
import { describe, it } from 'vitest'

import { defaultSettings } from '../../src/main/services/settings'
import { createEntryRootController } from '../../src/renderer/features/scan/entryRootController'
import type { EntryRootControllerDeps } from '../../src/renderer/features/scan/entryRootController'
import type { CategoryNetworkAction } from '../../src/renderer/features/scan/networkGuardStore'
import type { EntrySetupResult, ScanCategory } from '../../src/shared/ipc'

const makeSetupResult = (
  category: ScanCategory,
  entryRoot: string,
  delta: { added?: number; removed?: number; relocated?: number } = {},
): EntrySetupResult => {
  const settings = defaultSettings()
  settings.categories[category].entryRoot = entryRoot
  return {
    settings,
    added: delta.added ?? 0,
    removed: delta.removed ?? 0,
    relocated: delta.relocated ?? 0,
  }
}

const createHarness = (overrides: Partial<EntryRootControllerDeps> = {}) => {
  const calls: string[] = []
  const roots: Record<ScanCategory, string | null> = {
    el: null,
    lxt: null,
    pl: null,
    aoi: null,
  }
  const errors: Record<ScanCategory, string | null> = {
    el: null,
    lxt: null,
    pl: null,
    aoi: null,
  }
  const resetCategories: ScanCategory[] = []

  const deps: EntryRootControllerDeps = {
    guardAction: async (
      category: ScanCategory,
      action: CategoryNetworkAction,
    ) => {
      calls.push(`guard:${category}:${action}`)
      return true
    },
    pickDirectory: async (options) => {
      calls.push(`pick:${options?.defaultPath ?? ''}`)
      return null
    },
    getEntryRoot: (category) => roots[category],
    getCategoryError: (category) => errors[category],
    clearCategoryError: (category) => {
      calls.push(`clearError:${category}`)
      errors[category] = null
    },
    setupEntry: async (category, entryRoot) => {
      calls.push(`setup:${category}:${entryRoot}`)
      roots[category] = entryRoot
      return makeSetupResult(category, entryRoot, { added: 2 })
    },
    refreshEntry: async (category) => {
      calls.push(`refresh:${category}`)
      return makeSetupResult(category, roots[category] ?? '', { added: 1 })
    },
    clearEntry: async (category) => {
      calls.push(`clear:${category}`)
      roots[category] = null
      return true
    },
    resetScanState: (category) => {
      calls.push(`resetScan:${category}`)
      resetCategories.push(category)
    },
    ...overrides,
  }

  return {
    controller: createEntryRootController(deps),
    calls,
    roots,
    errors,
    resetCategories,
  }
}

describe('品类入口目录编排控制器 (entryRootController)', () => {
  it('网络守卫拦截时立即短路，不唤起目录框且不触发识别', async () => {
    const guardCalls: string[] = []
    const { controller, calls } = createHarness({
      guardAction: async (category, action) => {
        guardCalls.push(`guard:${category}:${action}`)
        return false
      },
    })

    const pickRes = await controller.pickEntryRoot('el')
    const commitRes = await controller.commitEntryRoot(
      'el',
      '\\\\10.108.164.2\\qj-dc-el\\DC',
    )
    const refreshRes = await controller.refreshEntryRoot('lxt')

    assert.equal(pickRes.status, 'blocked')
    assert.equal(commitRes.status, 'blocked')
    assert.equal(refreshRes.status, 'blocked')
    assert.deepEqual(guardCalls, [
      'guard:el:setup-entry',
      'guard:el:setup-entry',
      'guard:lxt:refresh-entry',
    ])
    assert.deepEqual(calls, [])
  })

  it('pickEntryRoot 透传当前 entryRoot 作为 defaultPath，取消选择无副作用，选中后触发回调并格式化结果', async () => {
    const pickedEvents: string[] = []
    const harness = createHarness()
    harness.roots.el = '\\\\10.108.164.2\\qj-dc-el\\DC'

    const cancelled = await harness.controller.pickEntryRoot('el', {
      onPicked: (p) => pickedEvents.push(p),
    })
    assert.equal(cancelled.status, 'cancelled')
    assert.deepEqual(pickedEvents, [])
    assert.deepEqual(harness.calls, [
      'guard:el:setup-entry',
      'pick:\\\\10.108.164.2\\qj-dc-el\\DC',
    ])

    const okPickCalls: string[] = []
    const okPickedEvents: string[] = []
    const okHarness = createHarness({
      pickDirectory: async (options) => {
        okPickCalls.push(options?.defaultPath ?? '')
        return { path: 'D:\\快捷方式\\森标-在线AOI', name: '森标-在线AOI' }
      },
    })
    okHarness.roots.aoi = 'D:\\旧目录'

    const saved = await okHarness.controller.pickEntryRoot('aoi', {
      onPicked: (p) => okPickedEvents.push(p),
    })
    assert.equal(saved.status, 'ok')
    assert.equal(saved.kind, 'saved')
    assert.equal(saved.pickedPath, 'D:\\快捷方式\\森标-在线AOI')
    assert.equal(saved.toast.title, '机台识别完成')
    assert.equal(saved.toast.message, '2 台新增')
    assert.deepEqual(okPickedEvents, ['D:\\快捷方式\\森标-在线AOI'])
    assert.deepEqual(okPickCalls, ['D:\\旧目录'])
    assert.deepEqual(okHarness.calls, [
      'guard:aoi:setup-entry',
      'setup:aoi:D:\\快捷方式\\森标-在线AOI',
    ])
  })

  it('清空入口目录成功时原子重置对应品类扫描态，失败时不误清扫描态且不吞错', async () => {
    const okHarness = createHarness()
    okHarness.roots.pl = 'D:\\快捷方式\\利珀'

    const cleared = await okHarness.controller.clearEntryRoot('pl', {
      consumeErrorForToast: true,
    })
    assert.equal(cleared.status, 'ok')
    assert.equal(cleared.kind, 'cleared')
    assert.equal(cleared.toast.title, '已移除当前目录')
    assert.deepEqual(okHarness.resetCategories, ['pl'])

    let failError: string | null = null
    const failHarness = createHarness({
      getCategoryError: () => failError,
      clearCategoryError: () => {
        failError = null
      },
      clearEntry: async () => {
        failError = '磁盘写配置失败'
        return false
      },
    })
    const failed = await failHarness.controller.clearEntryRoot('pl', {
      consumeErrorForToast: true,
    })
    assert.equal(failed.status, 'error')
    assert.equal(failed.error, '磁盘写配置失败')
    assert.deepEqual(failed.toast, {
      title: '移除当前目录失败',
      message: '磁盘写配置失败',
      type: 'error',
    })
    assert.equal(failError, null)
    assert.deepEqual(failHarness.resetCategories, [])
  })

  it('工作区态刷新失败返回错误 Toast 并清理 store 报错；引导卡态保留 store 报错供行内展示', async () => {
    let workspaceError: string | null = null
    const workspaceHarness = createHarness({
      getCategoryError: () => workspaceError,
      clearCategoryError: () => {
        workspaceError = null
      },
      refreshEntry: async () => {
        workspaceError = 'EL 共享目录不可达'
        return null
      },
    })
    const workspaceRes = await workspaceHarness.controller.refreshEntryRoot(
      'el',
      { consumeErrorForToast: true },
    )
    assert.equal(workspaceRes.status, 'error')
    assert.deepEqual(workspaceRes.toast, {
      title: '刷新机台列表失败',
      message: 'EL 共享目录不可达',
      type: 'error',
    })
    assert.equal(workspaceError, null)

    let setupError: string | null = null
    const setupHarness = createHarness({
      getCategoryError: () => setupError,
      clearCategoryError: () => {
        setupError = null
      },
      refreshEntry: async () => {
        setupError = 'EL 共享目录不可达'
        return null
      },
    })
    const setupRes = await setupHarness.controller.refreshEntryRoot('el', {
      consumeErrorForToast: false,
    })
    assert.equal(setupRes.status, 'error')
    assert.equal(setupRes.toast, null)
    assert.equal(setupRes.error, 'EL 共享目录不可达')
    assert.equal(setupError, 'EL 共享目录不可达')
  })

  it('commitEntryRoot 对空串与未变更路径正确短路或转入清空链路', async () => {
    const harness = createHarness()
    harness.errors.el = '旧错误'

    const noopEmpty = await harness.controller.commitEntryRoot('el', '   ')
    assert.equal(noopEmpty.status, 'noop')
    assert.equal(harness.errors.el, null)

    harness.roots.el = '\\\\10.108.164.2\\qj-dc-el\\DC'
    const noopSame = await harness.controller.commitEntryRoot(
      'el',
      '  \\\\10.108.164.2\\qj-dc-el\\DC  ',
    )
    assert.equal(noopSame.status, 'noop')

    const clearedByEmpty = await harness.controller.commitEntryRoot('el', '')
    assert.equal(clearedByEmpty.status, 'ok')
    assert.equal(clearedByEmpty.kind, 'cleared')
    assert.deepEqual(harness.resetCategories, ['el'])
  })
})
