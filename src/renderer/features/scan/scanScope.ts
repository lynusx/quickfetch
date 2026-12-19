import { useShallow } from 'zustand/react/shallow'
import { create } from 'zustand'
import type { StateStorage } from 'zustand/middleware'
import { createJSONStorage, devtools, persist } from 'zustand/middleware'

import type {
  AoiImageKind,
  AppSettings,
  Plant,
  ScanCategory,
  ScanHistoryItem,
  ScanTaskParams,
} from '@shared/ipc'
import {
  AOI_IMAGE_KIND_LABEL,
  DEFAULT_AOI_IMAGE_KIND,
  elPlantOf,
  PL_LEVELS,
  plantLabel,
} from '@shared/ipc'
import { SCAN_CATEGORY_META } from '@shared/scanCategories'

import { useSettingsStore } from '@/features/settings/settingsStore'
import {
  getAllAvailableTimes,
  getAllPaddedTimes,
  getShiftInfo,
} from '../../utils/common'
import { formatMachineKey, formatMachineName } from './machineDisplay'
import type {
  AoiSideGroup,
  PickableMachine,
} from './components/plant-machine-model'
import {
  aoiSideGroupOfName,
  compareMachineName,
  compareNatural,
  defaultSelectedKeys,
  isLxMachine,
  pickableMachinesFromSettings,
} from './components/plant-machine-model'

/**
 * Scan Scope（扫描范围）：单一类别的筛选状态、意图动作与统一派生投影。
 *
 * 把 store、默认播种（日期/班次/时段、利珀等级、首厂区非 LX 机台）、
 * 用户显式切换（切班次、切厂区/检测面分组、单选机台）、历史原子回填、
 * 目录/类型清单裁剪、`Scope Summary Bar` 摘要与扫描参数派生收拢在同一
 * seam 之后，消除 JSX `useEffect` / `useLayoutEffect` 对状态的隐式回写。
 */

export type ScanShift = '白班' | '夜班'

export const SCAN_SHIFTS: readonly ScanShift[] = ['白班', '夜班']

export interface ScanScopeState {
  plant: Plant
  selectedMachines: string[]
  date: string
  shift: ScanShift
  slots: string[]
  types: string[]
  levels: string[]
  imageKind: AoiImageKind
}

/** 页面与摘要条订阅影响扫描范围的核心字段 */
export type ScanScopeCoreSlice = Pick<
  ScanScopeState,
  | 'plant'
  | 'selectedMachines'
  | 'date'
  | 'shift'
  | 'slots'
  | 'types'
  | 'levels'
  | 'imageKind'
>

export interface ScanScopeDerived {
  configured: boolean
  hasMachines: boolean
  ready: boolean
  missing: string[]
  filterSignature: string
  params: Omit<ScanTaskParams, 'category'>
  summarySegments: string[]
  summaryTooltip: string
  summaryItems: Array<{ label: string; value: string }>
}

export interface ScanScopeMachineView {
  configured: boolean
  activeMachines: PickableMachine[]
  plants: Array<{ value: Plant; label: string; count: number }>
  /** 当前活跃厂区下的机台总数 */
  activeGroupTotal: number
}

export interface CreateScanScopeOptions {
  /** 测试注入内存存储；不传时默认使用内存存储（生产单例由 settings.json 持久化） */
  storage?: StateStorage
  /** 测试注入时钟；默认取当前系统时间 */
  now?: () => Date
  /** 类型选择变更回调，供生产单例同步回写到 settings.json */
  onTypesChange?: (types: string[]) => void
}

const createMemoryStorage = (): StateStorage => {
  const map = new Map<string, string>()

  return {
    getItem: (name) => map.get(name) ?? null,
    setItem: (name, value) => {
      map.set(name, value)
    },
    removeItem: (name) => {
      map.delete(name)
    },
  }
}

const plantOfCompositeKey = (key: string): string => {
  const idx = key.indexOf('/')
  return idx === -1 ? '' : key.slice(0, idx)
}

const plantResolverOf = (category: ScanCategory): ((key: string) => string) =>
  category === 'el' ? (key) => elPlantOf(key) ?? '' : plantOfCompositeKey

const shapeSlots = (list: string[], padded: boolean): string[] =>
  padded ? list.map((item) => item.padStart(2, '0')) : list

const formatDateLabel = (date: string): string =>
  date.length === 8
    ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`
    : date

const activeMachinesOf = (
  category: ScanCategory,
  settings: AppSettings | null,
): PickableMachine[] =>
  pickableMachinesFromSettings(category, settings)
    .filter((item) => !item.stale)
    .sort((a, b) => compareMachineName(a.name, b.name))

const derivePlants = (active: PickableMachine[]): Plant[] => {
  const names = [...new Set(active.map((item) => item.plant))]
  return names.sort((a, b) => compareNatural(plantLabel(a), plantLabel(b)))
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((item, idx) => item === b[idx])

export const deriveScopeView = (
  category: ScanCategory,
  slice: ScanScopeCoreSlice,
  settings: AppSettings | null,
): ScanScopeDerived => {
  const meta = SCAN_CATEGORY_META[category]
  const categoryConfig = settings?.categories[category]
  const configured = Boolean(categoryConfig?.entryRoot)
  const hasMachines = activeMachinesOf(category, settings).length > 0
  const typeCatalog = categoryConfig?.typeCatalog ?? []

  const ready =
    configured &&
    slice.selectedMachines.length > 0 &&
    (!meta.hasSlots || slice.slots.length > 0) &&
    (!meta.requiresLevels || slice.levels.length > 0) &&
    slice.types.length > 0 &&
    Boolean(slice.date)

  const missing = configured
    ? [
        slice.selectedMachines.length ? '' : '机台',
        slice.date ? '' : '日期',
        meta.hasSlots && !slice.slots.length ? '时段' : '',
        meta.requiresLevels && !slice.levels.length ? '缺陷等级' : '',
        slice.types.length
          ? ''
          : typeCatalog.length
            ? '不良类型'
            : '不良类型（点「编辑」添加）',
      ].filter(Boolean)
    : []

  const imageKind = meta.hasImageKind ? slice.imageKind : undefined
  const filterSignature = [
    slice.plant,
    slice.date,
    slice.shift,
    meta.hasSlots ? slice.slots.join(',') : '',
    meta.requiresLevels ? slice.levels.join(',') : '',
    imageKind ?? '',
    slice.types.join(','),
    slice.selectedMachines.join(','),
  ].join('|')

  const params: Omit<ScanTaskParams, 'category'> = {
    machines: slice.selectedMachines,
    date: slice.date,
    shift: slice.shift,
    slots: meta.hasSlots ? slice.slots : [],
    types: slice.types,
    ...(meta.requiresLevels ? { levels: slice.levels } : {}),
    ...(imageKind ? { aoiImageKind: imageKind } : {}),
  }

  const summarySegments: string[] = []
  const plantText = slice.plant ? plantLabel(slice.plant) : ''
  summarySegments.push(
    plantText
      ? `${plantText} ${slice.selectedMachines.length} 台`
      : `${slice.selectedMachines.length} 台机台`,
  )

  if (slice.date) {
    summarySegments.push(`${formatDateLabel(slice.date)} ${slice.shift}`)
  }

  if (meta.requiresLevels && slice.levels.length > 0) {
    summarySegments.push(`缺陷等级 ${slice.levels.join('/')}`)
  }

  if (meta.hasImageKind) {
    summarySegments.push(AOI_IMAGE_KIND_LABEL[slice.imageKind])
  }

  if (meta.hasSlots && slice.slots.length > 0) {
    summarySegments.push(`${slice.slots.length} 时段`)
  }

  if (slice.types.length > 0) {
    summarySegments.push(
      slice.types.length <= 2
        ? slice.types.join('、')
        : `${slice.types.slice(0, 2).join('、')} 等 ${slice.types.length} 类`,
    )
  }

  const summaryTooltip = [
    slice.selectedMachines.length > 0
      ? `机台：${slice.selectedMachines.map((item) => formatMachineKey(category, item)).join('、')}`
      : null,
    slice.types.length > 0 ? `不良类型：${slice.types.join('、')}` : null,
  ]
    .filter(Boolean)
    .join('\n')

  const machineDisplayNames = slice.selectedMachines.map((item) => {
    const slash = item.indexOf('/')
    const rawName = slash >= 0 ? item.slice(slash + 1) : item
    return formatMachineName(category, rawName)
  })

  const summaryItems: Array<{ label: string; value: string }> = []
  if (plantText) {
    summaryItems.push({ label: '厂区', value: plantText })
  }
  if (slice.date) {
    summaryItems.push({ label: '日期', value: formatDateLabel(slice.date) })
  }
  summaryItems.push({ label: '班次', value: slice.shift })
  if (meta.hasSlots && slice.slots.length > 0) {
    summaryItems.push({ label: '时段', value: slice.slots.join('、') })
  }
  if (meta.requiresLevels && slice.levels.length > 0) {
    summaryItems.push({ label: '缺陷等级', value: slice.levels.join('、') })
  }
  if (meta.hasImageKind) {
    summaryItems.push({
      label: '图片类型',
      value: AOI_IMAGE_KIND_LABEL[slice.imageKind],
    })
  }
  if (machineDisplayNames.length > 0) {
    summaryItems.push({
      label: '机台',
      value: machineDisplayNames.join('、'),
    })
  }
  if (slice.types.length > 0) {
    summaryItems.push({ label: '不良类型', value: slice.types.join('、') })
  }

  return {
    configured,
    hasMachines,
    ready,
    missing,
    filterSignature,
    params,
    summarySegments,
    summaryTooltip,
    summaryItems,
  }
}

export interface ScanScope {
  readonly category: ScanCategory
  /** 读取当前完整状态快照 */
  getState: () => ScanScopeState
  /** 按当前状态与配置计算完整派生视图 */
  project: (settings: AppSettings | null) => ScanScopeDerived
  /** 计算机台列表派生视图 */
  projectMachines: (settings: AppSettings | null) => ScanScopeMachineView
  /** 当前班次可选的全部时段 */
  availableSlots: (shift?: ScanShift) => string[]
  /** 首次默认播种 + 按最新配置裁剪过期机台/类型并补齐首厂区默认机台 */
  reconcile: (settings: AppSettings | null) => void
  /** 用户主动切换班次：重算对应时段（当前班次取到当前整点，另一班次清空） */
  changeShift: (shift: ScanShift) => void
  /** 历史记录原子回填并按当前配置归一化；不触发班次时段重播 */
  restore: (item: ScanHistoryItem, settings: AppSettings | null) => void
  setDate: (date: string) => void
  /**
   * 设置已选时段列表；遵守单班次约束并按班次自然顺序排列：
   * 若新增项属于另一班次，自动切换班次并清空原班次已选时段。
   */
  setSlots: (slots: string[]) => void
  /**
   * 勾选/取消勾选某个班次父节点：
   * - 若该班次全部时段已选中，则清空全部时段
   * - 否则自动切换到该班次并全选其下全部时段
   */
  toggleShiftGroup: (targetShift: ScanShift) => void
  setLevels: (levels: string[]) => void
  toggleAllLevels: () => void
  setTypes: (types: string[]) => void
  toggleAllTypes: (catalog: readonly string[]) => void
  addSelectedType: (type: string) => void
  removeSelectedType: (type: string) => void
  setImageKind: (imageKind: AoiImageKind) => void
  /**
   * 设置已选机台键列表；遵守单厂区约束：
   * 若新增项属于其他厂区，自动切换到该厂区并清空原厂区已选项。
   * 森标 AOI 同厂区内允许自由混选正检、背检与其他机台。
   */
  setSelectedMachines: (machines: string[]) => void
  /**
   * 勾选/取消勾选某个分组父节点（厂区，或 AOI 下的检测面）：
   * - 勾选厂区节点：若该厂区所有非 LX 机台已选中（或仅含 LX 且已有勾选），则清空全部（含 LX）；
   *   否则切换到该厂区并选中其下全部非 LX 机台
   * - 勾选 AOI 检测面节点：跨厂区时切换到该厂区并选中该检测面非 LX 机台；
   *   同厂区时仅切换该检测面的勾选状态，保留其他检测面已选机台
   */
  toggleMachineGroup: (
    targetPlant: Plant,
    settings: AppSettings | null,
    targetSide?: AoiSideGroup,
  ) => void
  /** 仅供同模块 React 订阅 hook 使用 */
  useSlice: <T>(selector: (state: ScanScopeState) => T) => T
}

export const createScanScope = (
  category: ScanCategory,
  options: CreateScanScopeOptions = {},
): ScanScope => {
  const meta = SCAN_CATEGORY_META[category]
  const plantOf = plantResolverOf(category)
  const now = options.now ?? (() => new Date())
  const storage = options.storage ?? createMemoryStorage()

  let dateSeeded = false
  let levelsSeeded = false
  let typesHydrated = false

  const store = create<ScanScopeState>()(
    devtools(
      persist<ScanScopeState, [], [], Pick<ScanScopeState, 'types'>>(
        () => ({
          plant: '',
          selectedMachines: [],
          date: '',
          shift: '白班',
          slots: [],
          types: [],
          levels: [],
          imageKind: DEFAULT_AOI_IMAGE_KIND,
        }),
        {
          name: `filter-types:${category}`,
          storage: createJSONStorage(() => storage),
          partialize: (state) => ({ types: state.types }),
        },
      ),
      { name: `filter:${category}` },
    ),
  )

  if (options.onTypesChange) {
    const notifyTypes = options.onTypesChange
    store.subscribe((state, prevState) => {
      if (state.types !== prevState.types) {
        notifyTypes(state.types)
      }
    })
  }

  const availableSlots = (
    shift: ScanShift = store.getState().shift,
  ): string[] => {
    if (!meta.hasSlots) return []

    return meta.paddedSlots
      ? getAllPaddedTimes(shift)
      : getAllAvailableTimes(shift)
  }

  const daySlotSet = new Set(availableSlots('白班'))
  const nightSlotSet = new Set(availableSlots('夜班'))

  const shiftOfSlot = (slot: string): ScanShift | null => {
    if (daySlotSet.has(slot)) return '白班'
    if (nightSlotSet.has(slot)) return '夜班'
    return null
  }

  const filterToPlant = (machines: string[], plant: Plant): string[] =>
    plant ? machines.filter((key) => plantOf(key) === plant) : machines

  const computeMachineView = (
    state: ScanScopeState,
    settings: AppSettings | null,
  ): ScanScopeMachineView => {
    const configured = Boolean(settings?.categories[category].entryRoot)
    const activeMachines = activeMachinesOf(category, settings)
    const plantNames = derivePlants(activeMachines)
    const plants = plantNames.map((name) => ({
      value: name,
      label: plantLabel(name),
      count: activeMachines.filter((item) => item.plant === name).length,
    }))

    const groupMachines = state.plant
      ? activeMachines.filter((item) => item.plant === state.plant)
      : activeMachines

    return {
      configured,
      activeMachines,
      plants,
      activeGroupTotal: groupMachines.length,
    }
  }

  const reconcile = (settings: AppSettings | null): void => {
    const cur = store.getState()
    const patch: Partial<ScanScopeState> = {}

    if (!dateSeeded) {
      dateSeeded = true
      if (!cur.date) {
        const info = getShiftInfo(now())
        patch.date = info.date
        patch.shift = info.shift
        patch.slots = meta.hasSlots
          ? shapeSlots(info.times, meta.paddedSlots)
          : []
      }
    }

    if (meta.requiresLevels && !levelsSeeded) {
      levelsSeeded = true
      if (cur.levels.length === 0) {
        patch.levels = [...PL_LEVELS]
      }
    }

    if (settings !== null) {
      const catalogSet = new Set(settings.categories[category].typeCatalog)
      let baseTypes = cur.types
      if (!typesHydrated) {
        typesHydrated = true
        const saved = settings.preferences.scanSelectedTypes[category]
        if (baseTypes.length === 0 && saved && saved.length > 0) {
          baseTypes = saved
        }
      }
      const aliveTypes = baseTypes.filter((type) => catalogSet.has(type))
      if (!sameList(aliveTypes, cur.types)) {
        patch.types = aliveTypes
      }

      const active = activeMachinesOf(category, settings)
      const allowedKeys = new Set(active.map((item) => item.key))
      let nextSelected = cur.selectedMachines.filter((key) =>
        allowedKeys.has(key),
      )

      const plants = derivePlants(active)
      if (plants.length > 0 && !plants.includes(cur.plant)) {
        const firstPlant = plants[0]
        patch.plant = firstPlant
        nextSelected =
          category === 'pl' ? [] : defaultSelectedKeys(active, firstPlant)
      }

      if (!sameList(nextSelected, cur.selectedMachines)) {
        patch.selectedMachines = nextSelected
      }
    }

    if (Object.keys(patch).length > 0) {
      store.setState(patch)
    }
  }

  return {
    category,
    getState: () => store.getState(),
    project: (settings) =>
      deriveScopeView(category, store.getState(), settings),
    projectMachines: (settings) =>
      computeMachineView(store.getState(), settings),
    availableSlots,
    reconcile,

    changeShift: (nextShift) => {
      const cur = store.getState()
      if (cur.shift === nextShift) return

      const { shift: currentShift, times } = getShiftInfo(now())
      const nextSlots =
        meta.hasSlots && nextShift === currentShift
          ? shapeSlots(times, meta.paddedSlots)
          : []

      store.setState({ shift: nextShift, slots: nextSlots })
    },

    restore: (item, settings) => {
      dateSeeded = true
      levelsSeeded = true
      typesHydrated = true

      const cur = store.getState()
      const {
        machines: picked,
        date,
        shift,
        slots,
        types,
        levels,
      } = item.params
      const restoredPlant =
        category === 'el'
          ? picked.length
            ? (elPlantOf(picked[0]) ?? '')
            : ''
          : (picked[0]?.split('/')[0] ?? '')
      const nextPlant = restoredPlant || cur.plant
      const nextImageKind =
        category === 'aoi'
          ? (item.params.aoiImageKind ?? DEFAULT_AOI_IMAGE_KIND)
          : cur.imageKind

      let nextSelected = filterToPlant(picked, nextPlant)

      let nextTypes = [...types]
      if (settings !== null) {
        const catalogSet = new Set(settings.categories[category].typeCatalog)
        nextTypes = nextTypes.filter((type) => catalogSet.has(type))

        const allowed = new Set(
          activeMachinesOf(category, settings).map((machine) => machine.key),
        )
        nextSelected = nextSelected.filter((key) => allowed.has(key))
      }

      store.setState({
        plant: nextPlant,
        imageKind: nextImageKind,
        selectedMachines: nextSelected,
        date,
        shift,
        slots: meta.hasSlots ? [...slots] : [],
        types: nextTypes,
        levels:
          meta.requiresLevels && levels?.length ? [...levels] : cur.levels,
      })
    },

    setDate: (date) => store.setState({ date }),
    setSlots: (slots) => {
      if (!meta.hasSlots) return

      const cur = store.getState()
      const unique = [...new Set(slots)]

      if (unique.length === 0) {
        store.setState({ slots: [] })
        return
      }

      const curSlotSet = new Set(cur.slots)
      const added = unique.filter((slot) => !curSlotSet.has(slot))
      const crossShiftSlot =
        cur.slots.length === 0
          ? unique[0]
          : added.find((slot) => {
              const owner = shiftOfSlot(slot)
              return owner !== null && owner !== cur.shift
            })

      const targetShift =
        (crossShiftSlot ? shiftOfSlot(crossShiftSlot) : null) ?? cur.shift
      const picked = new Set(unique)
      const ordered = availableSlots(targetShift).filter((slot) =>
        picked.has(slot),
      )

      store.setState({ shift: targetShift, slots: ordered })
    },
    toggleShiftGroup: (targetShift) => {
      if (!meta.hasSlots) return

      const cur = store.getState()
      const all = availableSlots(targetShift)
      const allSelected =
        cur.shift === targetShift &&
        all.length > 0 &&
        cur.slots.length === all.length

      store.setState({
        shift: targetShift,
        slots: allSelected ? [] : all,
      })
    },
    setLevels: (levels) => store.setState({ levels }),
    toggleAllLevels: () => {
      const cur = store.getState()
      store.setState({
        levels: cur.levels.length === PL_LEVELS.length ? [] : [...PL_LEVELS],
      })
    },
    setTypes: (types) => {
      typesHydrated = true
      store.setState({ types })
    },
    toggleAllTypes: (catalog) => {
      typesHydrated = true
      const cur = store.getState()
      store.setState({
        types: cur.types.length === catalog.length ? [] : [...catalog],
      })
    },
    addSelectedType: (type) => {
      typesHydrated = true
      const cur = store.getState()
      if (!cur.types.includes(type)) {
        store.setState({ types: [...cur.types, type] })
      }
    },
    removeSelectedType: (type) => {
      typesHydrated = true
      const cur = store.getState()
      if (cur.types.includes(type)) {
        store.setState({ types: cur.types.filter((item) => item !== type) })
      }
    },
    setImageKind: (imageKind) => store.setState({ imageKind }),
    setSelectedMachines: (machines) => {
      const cur = store.getState()
      const unique = [...new Set(machines)]

      if (unique.length === 0) {
        store.setState({ selectedMachines: [] })
        return
      }

      const curSelectedSet = new Set(cur.selectedMachines)
      const added = unique.filter((key) => !curSelectedSet.has(key))
      const crossPlantKey =
        cur.selectedMachines.length === 0
          ? unique[0]
          : added.find((key) => plantOf(key) !== cur.plant)

      const targetPlant = crossPlantKey
        ? plantOf(crossPlantKey) || cur.plant
        : cur.plant || plantOf(unique[0])

      store.setState({
        plant: targetPlant,
        selectedMachines: filterToPlant(unique, targetPlant),
      })
    },
    toggleMachineGroup: (targetPlant, settings, targetSide) => {
      const cur = store.getState()
      const active = activeMachinesOf(category, settings)
      const effectiveSide: AoiSideGroup | undefined = meta.hasSideFilter
        ? targetSide
        : undefined

      const groupMachines = active.filter(
        (item) =>
          item.plant === targetPlant &&
          (!effectiveSide || aoiSideGroupOfName(item.name) === effectiveSide),
      )
      const groupKeySet = new Set(groupMachines.map((item) => item.key))
      const nonLxKeys = groupMachines
        .filter((item) => !isLxMachine(item.name))
        .map((item) => item.key)

      const curSelectedSet = new Set(cur.selectedMachines)
      const isSamePlant = cur.plant === targetPlant
      const hasSelectedInGroup = groupMachines.some((item) =>
        curSelectedSet.has(item.key),
      )
      const allNonLxSelected =
        isSamePlant &&
        (nonLxKeys.length > 0
          ? nonLxKeys.every((key) => curSelectedSet.has(key))
          : hasSelectedInGroup)

      if (!effectiveSide || !isSamePlant) {
        store.setState({
          plant: targetPlant,
          selectedMachines: allNonLxSelected ? [] : nonLxKeys,
        })
        return
      }

      // 同厂区内切换 AOI 单个检测面：保留该厂区下其他检测面的已选机台
      if (allNonLxSelected) {
        store.setState({
          plant: targetPlant,
          selectedMachines: cur.selectedMachines.filter(
            (key) => !groupKeySet.has(key),
          ),
        })
        return
      }

      const merged = new Set([...cur.selectedMachines, ...nonLxKeys])
      const ordered = active
        .filter((item) => item.plant === targetPlant && merged.has(item.key))
        .map((item) => item.key)

      store.setState({
        plant: targetPlant,
        selectedMachines: ordered,
      })
    },

    useSlice: (selector) => store(useShallow(selector)),
  }
}

const scopes: Partial<Record<ScanCategory, ScanScope>> = {}

const sameStringList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index])

const createPersistedScope = (category: ScanCategory): ScanScope => {
  let hydrating = false
  let hydrated = false
  let touchedByUser = false

  const scope = createScanScope(category, {
    onTypesChange: (nextTypes) => {
      if (hydrating) return
      touchedByUser = true

      const currentSettings = useSettingsStore.getState().settings
      if (!currentSettings) return

      const currentMap = currentSettings.preferences.scanSelectedTypes
      const existing = currentMap[category] ?? []
      if (sameStringList(existing, nextTypes)) return

      const nextMap = { ...currentMap }
      if (nextTypes.length > 0) {
        nextMap[category] = nextTypes
      } else {
        delete nextMap[category]
      }

      void useSettingsStore
        .getState()
        .savePreferences({ scanSelectedTypes: nextMap })
    },
  })

  const tryHydrate = (settings: AppSettings | null): void => {
    if (hydrated || !settings) return
    hydrated = true
    if (touchedByUser) return

    hydrating = true
    try {
      const catalogSet = new Set(settings.categories[category].typeCatalog)
      const saved = (
        settings.preferences.scanSelectedTypes[category] ?? []
      ).filter((type) => catalogSet.has(type))
      if (saved.length > 0) {
        scope.setTypes(saved)
      }
    } finally {
      hydrating = false
    }
  }

  tryHydrate(useSettingsStore.getState().settings)
  if (!hydrated) {
    const unsubscribe = useSettingsStore.subscribe((state) => {
      if (state.settings) {
        tryHydrate(state.settings)
        unsubscribe()
      }
    })
  }

  return scope
}

export const scanScopeOf = (category: ScanCategory): ScanScope =>
  (scopes[category] ??= createPersistedScope(category))

/** 工作区与摘要条共用的窄订阅视图 */
export const useScanScopeView = (
  category: ScanCategory,
  settings: AppSettings | null,
): ScanScopeDerived => {
  const scope = scanScopeOf(category)
  const slice = scope.useSlice((state) => ({
    plant: state.plant,
    selectedMachines: state.selectedMachines,
    date: state.date,
    shift: state.shift,
    slots: state.slots,
    types: state.types,
    levels: state.levels,
    imageKind: state.imageKind,
  }))

  return deriveScopeView(category, slice, settings)
}
