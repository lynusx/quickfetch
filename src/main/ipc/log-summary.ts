import type { IpcInvokeMethod } from '../../shared/ipc'

/**
 * IPC 参数摘要：只保留排障需要的小字段。
 *
 * 大数组转 `{count, sample}`，Uint8Array 只留字节数，路径截断到 300 字符；
 * 最终 JSON 超过 4 KB 只留 `{__truncated:true}`。
 *
 * 用 `Record<IpcInvokeMethod, ...>` 穷举全部方法：新增 IPC 方法时若漏写
 * 摘要规则，编译期直接报错，不再静默落入兜底分支。
 */

const MAX_PATH_CHARS = 300
const MAX_SUMMARY_CHARS = 4096

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const truncatePath = (value: unknown): unknown =>
  typeof value === 'string' && value.length > MAX_PATH_CHARS
    ? `${value.slice(0, MAX_PATH_CHARS)}…(+${value.length - MAX_PATH_CHARS})`
    : value

const sample = (value: unknown): unknown =>
  Array.isArray(value)
    ? { count: value.length, sample: value.slice(0, 5) }
    : value

const emptySummary = (): Record<string, unknown> => ({})
const taskIdSummary = (args: readonly unknown[]): Record<string, unknown> => ({
  taskId: args[0],
})
const copyIdSummary = (args: readonly unknown[]): Record<string, unknown> => ({
  copyId: args[0],
})

const paramsSummary = (value: unknown): Record<string, unknown> => {
  const params = asRecord(value)

  return {
    category: params.category,
    date: params.date,
    shift: params.shift,
    machines: sample(params.machines),
    slots: sample(params.slots),
    types: sample(params.types),
    levels: sample(params.levels),
    aoiImageKind: params.aoiImageKind,
  }
}

const copyParamsSummary = (
  paramsValue: unknown,
  extra: Record<string, unknown>,
): Record<string, unknown> => {
  const params = asRecord(paramsValue)

  return {
    ...extra,
    layout: params.layout,
    conflict: params.conflict,
    machines: sample(params.machines),
  }
}

type ArgSummarizer = (args: readonly unknown[]) => Record<string, unknown>

const SUMMARIZERS: Record<IpcInvokeMethod, ArgSummarizer> = {
  createScanTask: (args) => paramsSummary(args[0]),
  startScanTask: taskIdSummary,
  pauseScanTask: taskIdSummary,
  resumeScanTask: taskIdSummary,
  cancelScanTask: taskIdSummary,
  getScanTask: taskIdSummary,
  getScanTaskImages: (args) => ({
    taskId: args[0],
    offset: args[1],
    limit: args[2],
  }),
  loadScanHistory: taskIdSummary,
  renameScanHistory: (args) => ({
    taskId: args[0],
    nameLength: typeof args[1] === 'string' ? args[1].length : 0,
  }),
  deleteScanHistory: taskIdSummary,
  setHistoryLimit: (args) => ({ limit: args[0] }),
  clearScanHistory: (args) => ({ category: args[0] }),
  listScanHistory: emptySummary,
  listExcelHistory: emptySummary,
  loadExcelHistory: (args) => ({ id: args[0] }),
  saveExcelHistory: (args) => {
    const params = asRecord(args[0])
    return {
      id: params.id,
      fileName: params.fileName,
      sheetCount: Array.isArray(params.sheets) ? params.sheets.length : 0,
    }
  },
  updateExcelHistoryFilter: (args) => {
    const filter = asRecord(args[1])
    return {
      id: args[0],
      sheetIndex: filter.sheetIndex,
      lines: sample(filter.selectedLines),
      defects: sample(filter.selectedDefects),
      processes:
        filter.selectedProcesses !== undefined
          ? sample(filter.selectedProcesses)
          : undefined,
    }
  },
  renameExcelHistory: (args) => ({
    id: args[0],
    nameLength: typeof args[1] === 'string' ? args[1].length : 0,
  }),
  deleteExcelHistory: (args) => ({ id: args[0] }),
  clearExcelHistory: emptySummary,
  setExcelHistoryLimit: (args) => ({ limit: args[0] }),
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
  setupEntryRoot: (args) => ({
    category: args[0],
    entryRoot: truncatePath(args[1]),
  }),
  checkNetwork: (args) => ({ category: args[0] }),
  refreshEntryMachines: (args) => ({ category: args[0] }),
  clearEntryRoot: (args) => ({ category: args[0] }),
  setTypeCatalog: (args) => ({
    category: args[0],
    types: sample(args[1]),
    groupCount: Object.keys(asRecord(args[2])).length,
  }),
  savePreferences: (args) => {
    const patch = asRecord(args[0])
    return { keys: Object.keys(patch), values: patch }
  },
  reprobeShares: (args) => ({ category: args[0], keys: sample(args[1]) }),
  previewCopyPlan: (args) =>
    copyParamsSummary(args[1], {
      taskId: args[0],
      targetDir: truncatePath(args[2]),
    }),
  startCopyTask: (args) =>
    copyParamsSummary(args[2], {
      taskId: args[0],
      targetDir: truncatePath(args[1]),
    }),
  revealCopyTarget: (args) => ({ targetDir: truncatePath(args[0]) }),
  pauseCopyTask: copyIdSummary,
  resumeCopyTask: copyIdSummary,
  cancelCopyTask: copyIdSummary,
  retryCopyFailures: copyIdSummary,
  getCopyTask: copyIdSummary,
  pickDirectory: (args) => ({ title: asRecord(args[0]).title }),
  pickExcel: () => ({}),
  readExcel: (args) => {
    const params = asRecord(args[0])
    const data = params.data

    return {
      dataBytes: ArrayBuffer.isView(data) ? data.byteLength : undefined,
    }
  },
  saveExcel: (args) => {
    const params = asRecord(args[0])
    const rows = params.rows
    const data = params.data

    return {
      defaultName: params.defaultName,
      rowCount: Array.isArray(rows) ? rows.length : undefined,
      dataBytes: ArrayBuffer.isView(data) ? data.byteLength : undefined,
    }
  },
  showItemInFolder: (args) => ({ filePath: truncatePath(args[0]) }),
}

export const summarizeIpcArgs = (
  method: IpcInvokeMethod,
  args: readonly unknown[],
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
