import type {
  CopyTaskParams,
  ElectronAPI,
  IpcInvokeMethod,
  ScanTaskParams,
} from '../../shared/ipc'

/**
 * IPC 参数与返回值摘要：强类型绑定到 `ElectronAPI` 契约，只保留排障需要的小字段。
 *
 * - 大数组转 `{count, sample}`，Uint8Array 只留字节数，路径截断到 300 字符；
 * - 最终 JSON 超过 4 KB 只留 `{__truncated:true}`；
 * - 映射类型直接推导自 `Parameters<ElectronAPI[K]>` 与 `Awaited<ReturnType<ElectronAPI[K]>>`，
 *   任意 IPC 签名变更都会在编译期同步校验日志摘要，杜绝静默打印 `undefined`。
 */

const MAX_PATH_CHARS = 300
const MAX_SUMMARY_CHARS = 4096

const truncatePath = (value: string | undefined): string | undefined =>
  typeof value === 'string' && value.length > MAX_PATH_CHARS
    ? `${value.slice(0, MAX_PATH_CHARS)}…(+${value.length - MAX_PATH_CHARS})`
    : value

const sample = <T>(value: readonly T[] | undefined): unknown =>
  Array.isArray(value)
    ? { count: value.length, sample: value.slice(0, 5) }
    : value

const emptySummary = (): Record<string, unknown> => ({})

const paramsSummary = (params: ScanTaskParams): Record<string, unknown> => ({
  category: params.category,
  date: params.date,
  shift: params.shift,
  machines: sample(params.machines),
  slots: sample(params.slots),
  types: sample(params.types),
  levels: sample(params.levels),
  aoiImageKind: params.aoiImageKind,
})

const copyParamsSummary = (
  params: CopyTaskParams,
  extra: Record<string, unknown>,
): Record<string, unknown> => ({
  ...extra,
  layout: params.layout,
  conflict: params.conflict,
  machines: sample(params.machines),
})

type ArgSummarizers = {
  [K in IpcInvokeMethod]: (
    args: Parameters<ElectronAPI[K]>,
  ) => Record<string, unknown>
}

const SUMMARIZERS: ArgSummarizers = {
  createScanTask: ([params]) => paramsSummary(params),
  startScanTask: ([taskId]) => ({ taskId }),
  pauseScanTask: ([taskId]) => ({ taskId }),
  resumeScanTask: ([taskId]) => ({ taskId }),
  cancelScanTask: ([taskId]) => ({ taskId }),
  getScanTask: ([taskId]) => ({ taskId }),
  getScanTaskImages: ([taskId, offset, limit]) => ({ taskId, offset, limit }),
  loadScanHistory: ([taskId]) => ({ taskId }),
  renameScanHistory: ([taskId, name]) => ({
    taskId,
    nameLength: name.length,
  }),
  deleteScanHistory: ([taskId]) => ({ taskId }),
  setHistoryLimit: ([limit]) => ({ limit }),
  clearScanHistory: ([category]) => ({ category }),
  listScanHistory: emptySummary,
  listExcelHistory: emptySummary,
  loadExcelHistory: ([id]) => ({ id }),
  saveExcelHistory: ([params]) => ({
    id: params.id,
    fileName: params.fileName,
    sheetCount: params.sheets.length,
  }),
  updateExcelHistoryFilter: ([id, filter]) => ({
    id,
    sheetIndex: filter.sheetIndex,
    lines: sample(filter.selectedLines),
    defects: sample(filter.selectedDefects),
    processes:
      filter.selectedProcesses !== undefined
        ? sample(filter.selectedProcesses)
        : undefined,
  }),
  renameExcelHistory: ([id, name]) => ({
    id,
    nameLength: name.length,
  }),
  deleteExcelHistory: ([id]) => ({ id }),
  clearExcelHistory: emptySummary,
  setExcelHistoryLimit: ([limit]) => ({ limit }),
  readSettings: emptySummary,
  getSettingsPath: emptySummary,
  getVersion: emptySummary,
  getLogInfo: emptySummary,
  openLogDir: emptySummary,
  getUpdateState: emptySummary,
  checkForUpdates: emptySummary,
  downloadUpdate: emptySummary,
  installUpdate: emptySummary,
  openUpdateReleasePage: emptySummary,
  setupEntryRoot: ([category, entryRoot]) => ({
    category,
    entryRoot: truncatePath(entryRoot),
  }),
  checkNetwork: ([category]) => ({ category }),
  refreshEntryMachines: ([category]) => ({ category }),
  clearEntryRoot: ([category]) => ({ category }),
  setTypeCatalog: ([category, types, groups]) => ({
    category,
    types: sample(types),
    groupCount: groups ? Object.keys(groups).length : 0,
  }),
  savePreferences: ([patch]) => ({
    keys: Object.keys(patch),
    values: patch,
  }),
  reprobeShares: ([category, keys]) => ({ category, keys: sample(keys) }),
  previewCopyPlan: ([taskId, params, targetDir]) =>
    copyParamsSummary(params, {
      taskId,
      targetDir: truncatePath(targetDir),
    }),
  startCopyTask: ([taskId, targetDir, params]) =>
    copyParamsSummary(params, {
      taskId,
      targetDir: truncatePath(targetDir),
    }),
  revealCopyTarget: ([targetDir]) => ({ targetDir: truncatePath(targetDir) }),
  pauseCopyTask: ([copyId]) => ({ copyId }),
  resumeCopyTask: ([copyId]) => ({ copyId }),
  cancelCopyTask: ([copyId]) => ({ copyId }),
  retryCopyFailures: ([copyId]) => ({ copyId }),
  getCopyTask: ([copyId]) => ({ copyId }),
  pickDirectory: ([options]) => ({
    title: options?.title,
    defaultPath: options?.defaultPath
      ? truncatePath(options.defaultPath)
      : undefined,
  }),
  pickExcel: emptySummary,
  readExcelFile: ([filePath]) => ({ filePath: truncatePath(filePath) }),
  readExcel: ([params]) => ({
    dataBytes: params.data.byteLength,
  }),
  saveExcel: ([params]) => ({
    defaultName: params.defaultName,
    rowCount: params.rows.length,
    sheetName: params.sheetName,
  }),
  showItemInFolder: ([filePath]) => ({ filePath: truncatePath(filePath) }),
  getStorageUsage: emptySummary,
  cleanupStorageAndRelaunch: ([mode]) => ({ mode }),
}

export const summarizeIpcArgs = <K extends IpcInvokeMethod>(
  method: K,
  args: Parameters<ElectronAPI[K]>,
): Record<string, unknown> => {
  try {
    const summary = SUMMARIZERS[method](args)
    const json = JSON.stringify(summary)

    return json && json.length > MAX_SUMMARY_CHARS
      ? { __truncated: true }
      : summary
  } catch {
    return { __unserializable: true }
  }
}

type ResultSummarizers = {
  [K in IpcInvokeMethod]?: (
    result: Awaited<ReturnType<ElectronAPI[K]>>,
  ) => Record<string, unknown> | undefined
}

const RESULT_SUMMARIZERS: ResultSummarizers = {
  checkNetwork: (res) => ({
    ok: res.ok,
    online: res.online,
    wifiSsid: res.wifiSsid,
    reason: res.reason,
  }),
  setupEntryRoot: (res) => ({
    added: res.added,
    removed: res.removed,
    relocated: res.relocated,
  }),
  refreshEntryMachines: (res) => ({
    added: res.added,
    removed: res.removed,
    relocated: res.relocated,
  }),
  getUpdateState: (res) => ({
    phase: res.phase,
    installMode: res.installMode,
    availableVersion: res.availableVersion,
    canInstall: res.canInstall,
    blockedByTasks: res.blockedByTasks,
  }),
  checkForUpdates: (res) => ({
    phase: res.phase,
    availableVersion: res.availableVersion,
    error: res.error,
  }),
  downloadUpdate: (res) => ({
    phase: res.phase,
    availableVersion: res.availableVersion,
    error: res.error,
  }),
  pickExcel: (filePath) =>
    filePath ? { filePath: truncatePath(filePath) } : { cancelled: true },
  readExcelFile: (res) => ({
    name: res.name,
    size: res.size,
    sheetCount: res.sheets.length,
  }),
  readExcel: (sheets) => ({
    sheetCount: sheets.length,
  }),
  saveExcel: (savedPath) =>
    savedPath
      ? { saved: true, filePath: truncatePath(savedPath) }
      : { saved: false },
  createScanTask: (res) => ({ taskId: res.id, status: res.status }),
  previewCopyPlan: (res) => ({
    total: res.total,
    totalBytes: res.totalBytes,
    sizeUnknown: res.sizeUnknown,
  }),
  startCopyTask: (res) => ({ copyId: res.id, status: res.status }),
  getStorageUsage: (res) => ({
    cacheBytes: res.cacheBytes,
    allDataBytes: res.allDataBytes,
  }),
  cleanupStorageAndRelaunch: (res) => ({
    ok: res.ok,
    blockedReason: res.blockedReason,
  }),
}

/** 对高价值 IPC 通道提取轻量返回值摘要，辅助真机无开发环境排障 */
export const summarizeIpcResult = <K extends IpcInvokeMethod>(
  method: K,
  result: Awaited<ReturnType<ElectronAPI[K]>>,
): Record<string, unknown> | undefined => {
  const summarizer = RESULT_SUMMARIZERS[method] as
    | ((
        value: Awaited<ReturnType<ElectronAPI[K]>>,
      ) => Record<string, unknown> | undefined)
    | undefined
  if (!summarizer) return undefined

  try {
    const summary = summarizer(result)
    if (!summary) return undefined
    const json = JSON.stringify(summary)
    return json && json.length > MAX_SUMMARY_CHARS
      ? { __truncated: true }
      : summary
  } catch {
    return { __unserializable: true }
  }
}
