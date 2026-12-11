import { create } from 'zustand'
import { devtools } from 'zustand/middleware'

import { DEFAULT_PREFERENCES } from '@shared/ipc'
import type {
  AppPreferences,
  AppSettings,
  CategoryConfig,
  EntrySetupResult,
  PreferenceKey,
  ScanCategory,
} from '@shared/ipc'
import { SCAN_CATEGORY_LABEL } from '@shared/scanCategories'
import { toErrorMessage } from '@/utils/error'

export interface SettingsClientApi {
  readSettings: () => Promise<AppSettings>
  setupEntryRoot: (
    category: ScanCategory,
    entryRoot: string,
  ) => Promise<EntrySetupResult>
  refreshEntryMachines: (category: ScanCategory) => Promise<EntrySetupResult>
  clearEntryRoot: (category: ScanCategory) => Promise<AppSettings>
  reprobeShares: (
    category: 'lxt' | 'pl',
    keys?: string[],
  ) => Promise<AppSettings>
  setHistoryLimit: (limit: number) => Promise<AppSettings>
  setExcelHistoryLimit: (limit: number) => Promise<AppSettings>
  savePreferences: (patch: Partial<AppPreferences>) => Promise<AppSettings>
  setTypeCatalog: (
    category: ScanCategory,
    types: string[],
    groups?: Record<string, string>,
  ) => Promise<AppSettings>
}

interface SettingsState {
  settings: AppSettings | null
  loading: boolean
  saving: boolean
  /** 全局设置页自身的操作错误 */
  error: string | null
  /** 按品类隔离的入口目录/机台操作错误，避免 EL 报错串到其他品类页面 */
  categoryErrors: Partial<Record<ScanCategory, string | null>>
  /** 按品类隔离的入口识别/共享探测忙碌态，避免力禧特探测锁定 EL/AOI 或设置页按钮 */
  categorySaving: Partial<Record<ScanCategory, boolean>>
}

export interface LoadSettingsOptions {
  /** 为 true 时忽略已水合缓存，强制向主进程重新读取配置 */
  force?: boolean
}

interface SettingsAction {
  /**
   * 确保配置已水合；默认合并并发在途请求且已水合后直接短路，
   * 避免切换路由重复触发 IPC 与磁盘读取。
   */
  load: (options?: LoadSettingsOptions) => Promise<void>
  /** 设置某类入口根目录并识别机台；返回增量识别结果 */
  setupEntry: (
    category: ScanCategory,
    entryRoot: string,
  ) => Promise<EntrySetupResult | null>
  /** 按某类当前入口重新识别机台（力禧特/利珀自动串联共享重探） */
  refreshEntry: (category: ScanCategory) => Promise<EntrySetupResult | null>
  /** 清空某类入口目录配置与机台列表，回到未配置空状态 */
  clearEntry: (category: ScanCategory) => Promise<boolean>
  /** 调整历史保留条数；界面先改再落盘，写失败会按字段回滚；返回是否保存成功 */
  saveHistoryLimit: (limit: number) => Promise<boolean>
  /** 调整 Excel 解析历史保留条数；界面先改再落盘，写失败会按字段回滚 */
  saveExcelHistoryLimit: (limit: number) => Promise<boolean>
  /** 局部更新复制与性能偏好；界面先改再落盘，写失败会按字段回滚；返回是否保存成功 */
  savePreferences: (patch: Partial<AppPreferences>) => Promise<boolean>
  /** 强制重新探测共享目录并写回配置 */
  reprobeShares: (category: 'lxt' | 'pl') => Promise<boolean>
  /** 往某类的可选不良清单里加一项（可附带分组）；界面先改再落盘，写失败会回滚 */
  addType: (
    category: ScanCategory,
    type: string,
    group?: string,
  ) => Promise<void>
  /** 从某类的清单里删一项（同步清理分组映射） */
  removeType: (category: ScanCategory, type: string) => Promise<void>
  /** 修改或清除某项类型的所属分组（传入 null 或空串表示独立分组） */
  setTypeGroup: (
    category: ScanCategory,
    type: string,
    group: string | null,
  ) => Promise<void>
  clearError: (category?: ScanCategory) => void
}

/** 界面上直接用的偏好，配置还没读回来时给默认值 */
export const selectPreferences = (state: {
  settings: AppSettings | null
}): AppPreferences => state.settings?.preferences ?? DEFAULT_PREFERENCES

/**
 * 未加载配置时的稳定空类别配置。
 *
 * 必须使用模块级常量引用，避免 `useSyncExternalStore` 因每次返回新对象无限重渲染。
 */
const EMPTY_CATEGORY: CategoryConfig<never> = {
  entryRoot: null,
  machines: [],
  skipped: [],
  updatedAt: null,
  typeCatalog: [],
  typeGroups: {},
}

const CATEGORY_CONFIG_SELECTORS: {
  [K in ScanCategory]: (state: {
    settings: AppSettings | null
  }) => AppSettings['categories'][K]
} = {
  el: (state) => state.settings?.categories.el ?? EMPTY_CATEGORY,
  lxt: (state) => state.settings?.categories.lxt ?? EMPTY_CATEGORY,
  pl: (state) => state.settings?.categories.pl ?? EMPTY_CATEGORY,
  aoi: (state) => state.settings?.categories.aoi ?? EMPTY_CATEGORY,
}

export const selectCategoryConfig = <K extends ScanCategory>(
  category: K,
): ((state: { settings: AppSettings | null }) => AppSettings['categories'][K]) =>
  CATEGORY_CONFIG_SELECTORS[category]

const CATEGORY_ERROR_SELECTORS: Record<
  ScanCategory,
  (state: {
    categoryErrors: Partial<Record<ScanCategory, string | null>>
  }) => string | null
> = {
  el: (state) => state.categoryErrors.el ?? null,
  lxt: (state) => state.categoryErrors.lxt ?? null,
  pl: (state) => state.categoryErrors.pl ?? null,
  aoi: (state) => state.categoryErrors.aoi ?? null,
}

export const selectCategoryError = (category: ScanCategory) =>
  CATEGORY_ERROR_SELECTORS[category]

const CATEGORY_SAVING_SELECTORS: Record<
  ScanCategory,
  (state: {
    categorySaving: Partial<Record<ScanCategory, boolean>>
  }) => boolean
> = {
  el: (state) => Boolean(state.categorySaving.el),
  lxt: (state) => Boolean(state.categorySaving.lxt),
  pl: (state) => Boolean(state.categorySaving.pl),
  aoi: (state) => Boolean(state.categorySaving.aoi),
}

export const selectCategorySaving = (category: ScanCategory) =>
  CATEGORY_SAVING_SELECTORS[category]

const EMPTY_ENV_OVERRIDES: PreferenceKey[] = []

/** 被环境变量接管、设置页里改了也不生效的项 */
export const selectEnvOverrides = (state: {
  settings: AppSettings | null
}): PreferenceKey[] => state.settings?.envOverrides ?? EMPTY_ENV_OVERRIDES

const sameStringArray = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index])

const sameStringRecord = (
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean => {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  return (
    keysA.length === keysB.length && keysA.every((key) => a[key] === b[key])
  )
}

const withTypeCatalog = (
  settings: AppSettings,
  category: ScanCategory,
  typeCatalog: string[],
  typeGroups: Record<string, string>,
): AppSettings => ({
  ...settings,
  categories: {
    ...settings.categories,
    [category]: {
      ...settings.categories[category],
      typeCatalog,
      typeGroups,
    },
  } as AppSettings['categories'],
})

interface OptimisticSpec {
  errorLabel: string
  category?: ScanCategory
  applyOptimistic: (current: AppSettings) => AppSettings
  request: () => Promise<AppSettings>
  commitSaved: (current: AppSettings, saved: AppSettings) => AppSettings
  rollback: (current: AppSettings, before: AppSettings) => AppSettings
}

/**
 * 创建渲染端配置 Store；测试可注入内存 API，生产默认惰性走 `window.electronAPI`。
 */
export const createRendererSettingsStore = (
  injectedApi?: SettingsClientApi,
) => {
  const api = (): SettingsClientApi => injectedApi ?? window.electronAPI
  let inflightLoad: Promise<void> | null = null
  let inflightToken: object | null = null

  const store = create<SettingsState & SettingsAction>()(
    devtools((set, get) => {
      const errorPatch = (
        state: SettingsState,
        message: string | null,
        category?: ScanCategory,
      ): Partial<SettingsState> =>
        category
          ? { categoryErrors: { ...state.categoryErrors, [category]: message } }
          : { error: message }

      const runOptimistic = async (spec: OptimisticSpec): Promise<boolean> => {
        const before = get().settings

        set((state) => ({
          ...(before ? { settings: spec.applyOptimistic(before) } : {}),
          ...errorPatch(state, null, spec.category),
        }))

        try {
          const saved = await spec.request()
          set((state) => ({
            settings: state.settings
              ? spec.commitSaved(state.settings, saved)
              : saved,
            ...errorPatch(state, null, spec.category),
          }))
          return true
        } catch (error) {
          const message = toErrorMessage(error, spec.errorLabel)
          set((state) => ({
            ...(state.settings && before
              ? { settings: spec.rollback(state.settings, before) }
              : {}),
            ...errorPatch(state, message, spec.category),
          }))
          return false
        }
      }

      const patchTypeCatalog = async (
        category: ScanCategory,
        mutate: (
          types: string[],
          groups: Record<string, string>,
        ) => { types: string[]; groups: Record<string, string> },
      ): Promise<void> => {
        const current = get().settings
        if (!current) return

        const prevTypes = current.categories[category].typeCatalog
        const prevGroups = current.categories[category].typeGroups
        const next = mutate(prevTypes, prevGroups)
        if (
          sameStringArray(next.types, prevTypes) &&
          sameStringRecord(next.groups, prevGroups)
        ) {
          return
        }

        const matchesPending = (target: AppSettings): boolean =>
          sameStringArray(
            target.categories[category].typeCatalog,
            next.types,
          ) &&
          sameStringRecord(target.categories[category].typeGroups, next.groups)

        await runOptimistic({
          errorLabel: '保存类型清单失败',
          category,
          applyOptimistic: (base) =>
            withTypeCatalog(base, category, next.types, next.groups),
          request: () =>
            api().setTypeCatalog(category, next.types, next.groups),
          commitSaved: (latest, saved) =>
            matchesPending(latest)
              ? withTypeCatalog(
                  latest,
                  category,
                  saved.categories[category].typeCatalog,
                  saved.categories[category].typeGroups,
                )
              : latest,
          rollback: (latest, before) =>
            matchesPending(latest)
              ? withTypeCatalog(
                  latest,
                  category,
                  before.categories[category].typeCatalog,
                  before.categories[category].typeGroups,
                )
              : latest,
        })
      }

      return {
        settings: null,
        loading: false,
        saving: false,
        error: null,
        categoryErrors: {},
        categorySaving: {},

        load: (options) => {
          const force = options?.force === true

          if (!force && get().settings !== null) {
            return Promise.resolve()
          }

          if (!force && inflightLoad) {
            return inflightLoad
          }

          const token = {}
          inflightToken = token

          const run = (async () => {
            set({ loading: true, error: null })
            try {
              const settings = await api().readSettings()
              set({ settings })
            } catch (error) {
              set({ error: toErrorMessage(error, '读取配置失败') })
            } finally {
              if (inflightToken === token) {
                inflightToken = null
                inflightLoad = null
              }
              set({ loading: false })
            }
          })()

          inflightLoad = run
          return run
        },

        setupEntry: async (category, entryRoot) => {
          set((state) => ({
            categorySaving: { ...state.categorySaving, [category]: true },
            ...errorPatch(state, null, category),
          }))
          const label =
            category === 'el'
              ? '保存入口目录失败'
              : `识别${SCAN_CATEGORY_LABEL[category]}入口失败`

          try {
            const result = await api().setupEntryRoot(category, entryRoot)
            set({ settings: result.settings })
            return result
          } catch (error) {
            set((state) =>
              errorPatch(state, toErrorMessage(error, label), category),
            )
            return null
          } finally {
            set((state) => ({
              categorySaving: { ...state.categorySaving, [category]: false },
            }))
          }
        },

        refreshEntry: async (category) => {
          set((state) => ({
            categorySaving: { ...state.categorySaving, [category]: true },
            ...errorPatch(state, null, category),
          }))
          const hasShares = category === 'lxt' || category === 'pl'
          const label = hasShares
            ? '重新识别入口并探测共享失败'
            : '重新识别机台失败'

          try {
            // 主进程 refreshEntryMachines 对力禧特/利珀已单次原子串联有界并发共享重探
            const result = await api().refreshEntryMachines(category)
            set({ settings: result.settings })
            return result
          } catch (error) {
            set((state) =>
              errorPatch(state, toErrorMessage(error, label), category),
            )
            return null
          } finally {
            set((state) => ({
              categorySaving: { ...state.categorySaving, [category]: false },
            }))
          }
        },

        clearEntry: async (category) => {
          set((state) => ({
            categorySaving: { ...state.categorySaving, [category]: true },
            ...errorPatch(state, null, category),
          }))

          try {
            const settings = await api().clearEntryRoot(category)
            set({ settings })
            return true
          } catch (error) {
            set((state) =>
              errorPatch(
                state,
                toErrorMessage(error, '清空入口目录失败'),
                category,
              ),
            )
            return false
          } finally {
            set((state) => ({
              categorySaving: { ...state.categorySaving, [category]: false },
            }))
          }
        },

        saveHistoryLimit: (limit) =>
          runOptimistic({
            errorLabel: '保存历史保留条数失败',
            applyOptimistic: (base) => ({ ...base, historyLimit: limit }),
            request: () => api().setHistoryLimit(limit),
            commitSaved: (latest, saved) =>
              latest.historyLimit === limit
                ? { ...latest, historyLimit: saved.historyLimit }
                : latest,
            rollback: (latest, before) =>
              latest.historyLimit === limit
                ? { ...latest, historyLimit: before.historyLimit }
                : latest,
          }),

        saveExcelHistoryLimit: (limit) =>
          runOptimistic({
            errorLabel: '保存 Excel 历史保留条数失败',
            applyOptimistic: (base) => ({ ...base, excelHistoryLimit: limit }),
            request: () => api().setExcelHistoryLimit(limit),
            commitSaved: (latest, saved) =>
              latest.excelHistoryLimit === limit
                ? { ...latest, excelHistoryLimit: saved.excelHistoryLimit }
                : latest,
            rollback: (latest, before) =>
              latest.excelHistoryLimit === limit
                ? { ...latest, excelHistoryLimit: before.excelHistoryLimit }
                : latest,
          }),

        savePreferences: (patch) => {
          const keys = Object.keys(patch) as (keyof AppPreferences)[]

          return runOptimistic({
            errorLabel: '保存设置失败',
            applyOptimistic: (base) => ({
              ...base,
              preferences: { ...base.preferences, ...patch },
            }),
            request: () => api().savePreferences(patch),
            commitSaved: (latest, saved) => {
              const preferences = { ...latest.preferences }
              for (const key of keys) {
                if (preferences[key] === patch[key]) {
                  Object.assign(preferences, { [key]: saved.preferences[key] })
                }
              }
              return {
                ...latest,
                preferences,
                envOverrides: saved.envOverrides,
              }
            },
            rollback: (latest, before) => {
              const preferences = { ...latest.preferences }
              for (const key of keys) {
                if (preferences[key] === patch[key]) {
                  Object.assign(preferences, { [key]: before.preferences[key] })
                }
              }
              return { ...latest, preferences }
            },
          })
        },

        reprobeShares: async (category) => {
          set((state) => ({
            categorySaving: { ...state.categorySaving, [category]: true },
            ...errorPatch(state, null, category),
          }))
          try {
            const settings = await api().reprobeShares(category)
            set({ settings })
            return true
          } catch (error) {
            set((state) =>
              errorPatch(
                state,
                toErrorMessage(error, '重新探测共享失败'),
                category,
              ),
            )
            return false
          } finally {
            set((state) => ({
              categorySaving: { ...state.categorySaving, [category]: false },
            }))
          }
        },

        addType: (category, type, group) =>
          patchTypeCatalog(category, (types, groups) => {
            const nextTypes = types.includes(type) ? types : [...types, type]
            const trimmedGroup = group?.trim() ?? ''
            if (!trimmedGroup) {
              return { types: nextTypes, groups }
            }
            return {
              types: nextTypes,
              groups: { ...groups, [type]: trimmedGroup },
            }
          }),

        removeType: (category, type) =>
          patchTypeCatalog(category, (types, groups) => {
            const nextTypes = types.filter((item) => item !== type)
            if (!(type in groups)) {
              return { types: nextTypes, groups }
            }
            const nextGroups = { ...groups }
            delete nextGroups[type]
            return { types: nextTypes, groups: nextGroups }
          }),

        setTypeGroup: (category, type, group) =>
          patchTypeCatalog(category, (types, groups) => {
            if (!types.includes(type)) return { types, groups }
            const trimmedGroup = group?.trim() ?? ''
            if (!trimmedGroup) {
              if (!(type in groups)) return { types, groups }
              const nextGroups = { ...groups }
              delete nextGroups[type]
              return { types, groups: nextGroups }
            }
            if (groups[type] === trimmedGroup) return { types, groups }
            return {
              types,
              groups: { ...groups, [type]: trimmedGroup },
            }
          }),

        clearError: (category) =>
          set((state) =>
            category
              ? errorPatch(state, null, category)
              : { error: null, categoryErrors: {} },
          ),
      }
    }),
  )

  return store
}

export const useSettingsStore = createRendererSettingsStore()
