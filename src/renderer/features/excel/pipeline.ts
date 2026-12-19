import {
  COUNT_COLUMN_HEADER,
  TOTAL_ROW_LABEL,
} from '../../../shared/excelExport'
import type { ExcelFile, ExcelSheet } from './types'

/**
 * Excel 预览的纯逻辑：表头识别、解析、纯函数筛选、工序计数与多向排列。
 *
 * 这里不 import React / zustand / Electron / 浏览器 API，测试可以直接在 Node 中
 * 运行；hook 只保留 IPC 读写、clipboard 与 store 写回。
 */

export type HeaderMode = 'single' | 'double' | 'single-anonymous'

/** 公共字段列索引（首个进站时间列之前） */
export interface PublicColumns {
  waferIdCol: number
  lineCol: number
  defectCol: number
}

/** 单个工序的列元数据（严格按工作表从左到右顺序） */
export interface ProcessMeta {
  name: string
  startCol: number
  endCol: number
  deviceCol: number
}

/** 清洗后的单条有效数据行（跳过全空行） */
export interface ParsedRow {
  waferId: string
  line: string
  defect: string
  /** 按工序索引对齐（与 ParsedSheet.processes 一一对应），值为已 trim 的机台号，空为 '' */
  devices: string[]
}

/** 工作表解析后的结构化数据 */
export interface ParsedSheet {
  headerMode: HeaderMode | null
  publicColumns: PublicColumns
  processes: ProcessMeta[]
  rows: ParsedRow[]
  lines: Set<string>
  defects: Set<string>
}

export interface FilterCriteria {
  /** undefined 表示该维度不过滤；[] 表示清空该维度 */
  selectedLines?: readonly string[]
  selectedDefects?: readonly string[]
}

export interface DeviceCountItem {
  device: string
  count: number
}

/** 单个工序的统计块 */
export interface ProcessStatBlock {
  processName: string
  items: DeviceCountItem[]
  total: number
}

export type LayoutDirection = 'vertical' | 'horizontal'

export interface LayoutConfig {
  direction: LayoutDirection
  /** 垂直方向：每列工序数（默认 3）；水平方向：每行工序数（默认 4） */
  groupSize: number
}

export const DEFAULT_VERTICAL_GROUP_SIZE = 3
export const DEFAULT_HORIZONTAL_GROUP_SIZE = 4
export const DEFAULT_LAYOUT: LayoutConfig = {
  direction: 'vertical',
  groupSize: DEFAULT_VERTICAL_GROUP_SIZE,
}

export const BLANK_DEVICE_LABEL = '(空白)'
export { COUNT_COLUMN_HEADER, TOTAL_ROW_LABEL }

const ENTRY_TIME_KEYWORD = '进站时间'
const ANONYMOUS_PROCESS_PREFIX = '工序'
const DEVICE_CODE_SEGMENT_INDEX = 3
const HAS_LETTER_REGEX = /[a-zA-Z]/

/**
 * 从机台号中提取工序简码：遵循 `xxx_xx_xx_<简码>_...`（下划线第 4 段且含字母）。
 */
const extractProcessCodeFromDevice = (device: string): string | null => {
  const trimmed = device.trim()
  if (!trimmed) return null
  const segments = trimmed.split('_')
  if (segments.length <= DEVICE_CODE_SEGMENT_INDEX) return null
  const candidate = segments[DEVICE_CODE_SEGMENT_INDEX]?.trim() ?? ''
  return HAS_LETTER_REGEX.test(candidate) ? candidate : null
}

/**
 * 为无名工序单行表头的单个工序块推断名称：
 * 扫描该工序设备列所有非空机台号，取提取出的简码众数；无有效简码时兜底为 `工序N`。
 */
const inferAnonymousProcessName = (
  rows: readonly ParsedRow[],
  procIndex: number,
): string => {
  const counts = new Map<string, number>()
  for (const row of rows) {
    const code = extractProcessCodeFromDevice(row.devices[procIndex] ?? '')
    if (!code) continue
    counts.set(code, (counts.get(code) ?? 0) + 1)
  }

  let bestCode: string | null = null
  let bestCount = 0
  for (const [code, count] of counts.entries()) {
    if (count > bestCount) {
      bestCode = code
      bestCount = count
    }
  }

  return bestCode ?? `${ANONYMOUS_PROCESS_PREFIX}${procIndex + 1}`
}

/** 为重复的推断工序名追加 ` (2)`、` (3)` 后缀，保证工序筛选按名称唯一。 */
const deduplicateProcessNames = (processes: ProcessMeta[]): void => {
  const used = new Set<string>()
  const counts = new Map<string, number>()

  for (const proc of processes) {
    const base = proc.name
    const count = (counts.get(base) ?? 0) + 1
    counts.set(base, count)

    if (count === 1 && !used.has(base)) {
      used.add(base)
      continue
    }

    let suffix = count
    let candidate = `${base} (${suffix})`
    while (used.has(candidate)) {
      suffix += 1
      candidate = `${base} (${suffix})`
    }
    proc.name = candidate
    used.add(candidate)
  }
}

const emptySheet = (): ExcelSheet => ({
  name: '',
  data: [],
  rowCount: 0,
  colCount: 0,
})

const emptyParsedSheet = (): ParsedSheet => ({
  headerMode: null,
  publicColumns: { waferIdCol: -1, lineCol: -1, defectCol: -1 },
  processes: [],
  rows: [],
  lines: new Set<string>(),
  defects: new Set<string>(),
})

const toTrimmedString = (value: string | number | null | undefined): string =>
  String(value ?? '').trim()

const normalizeGroupSize = (layout: LayoutConfig): number => {
  const fallback =
    layout.direction === 'horizontal'
      ? DEFAULT_HORIZONTAL_GROUP_SIZE
      : DEFAULT_VERTICAL_GROUP_SIZE
  const raw = Number.isFinite(layout.groupSize)
    ? Math.floor(layout.groupSize)
    : fallback
  return Math.max(1, raw)
}

/** 在指定列区间内查找机台列：优先精确匹配 设备ID，回退匹配 设备 */
const findDeviceCol = (
  headers: (string | number | null | undefined)[],
  startCol: number,
  endCol: number,
  processName?: string,
): number => {
  const extractSub = (col: number): string => {
    const raw = toTrimmedString(headers[col])
    if (processName && raw.startsWith(processName)) {
      return raw.slice(processName.length).trim()
    }
    return raw
  }

  for (let col = startCol; col <= endCol; col++) {
    if (extractSub(col) === '设备ID') return col
  }
  for (let col = startCol; col <= endCol; col++) {
    if (extractSub(col) === '设备') return col
  }
  for (let col = startCol; col <= endCol; col++) {
    const sub = extractSub(col)
    if (sub.endsWith('设备ID') || sub.endsWith('设备')) return col
  }
  return -1
}

/** 从公共字段区（0 .. firstProcessCol - 1）提取公共列索引 */
const findPublicColumns = (
  headerRow1: (string | number | null | undefined)[],
  headerRow2: (string | number | null | undefined)[] | undefined,
  firstProcessCol: number,
): PublicColumns => {
  let waferIdCol = -1
  let lineCol = -1
  let defectCol = -1

  for (let col = 0; col < firstProcessCol; col++) {
    const label =
      toTrimmedString(headerRow1[col]) ||
      (headerRow2 ? toTrimmedString(headerRow2[col]) : '')

    if (label === 'WaferID' && waferIdCol === -1) {
      waferIdCol = col
    } else if (label === '线别' && lineCol === -1) {
      lineCol = col
    } else if (label === '不良项' && defectCol === -1) {
      defectCol = col
    }
  }

  return { waferIdCol, lineCol, defectCol }
}

/**
 * 解析工作表：按「双行表头 -> 标准单行表头 -> 无名工序单行表头」顺序识别表头、
 * 公共字段、全部工序（按列顺序、不剔除）及有效数据行。
 */
export const parseSheet = (sheet: ExcelSheet): ParsedSheet => {
  if (sheet.rowCount < 2 || sheet.colCount === 0) return emptyParsedSheet()

  const headerRow1 = sheet.data[0] || []
  const headerRow2 = sheet.data[1] || []
  const colCount = Math.max(
    sheet.colCount,
    headerRow1.length,
    headerRow2.length,
  )

  // 1. 判定双行表头：第 2 行存在「进站时间」
  let doubleFirstProcessCol = -1
  for (let col = 0; col < colCount; col++) {
    if (toTrimmedString(headerRow2[col]) === ENTRY_TIME_KEYWORD) {
      doubleFirstProcessCol = col
      break
    }
  }

  let headerMode: HeaderMode | null = null
  let firstProcessCol = -1
  let dataStartRow = 0
  const processes: ProcessMeta[] = []

  if (doubleFirstProcessCol >= 0) {
    if (sheet.rowCount < 3) return emptyParsedSheet()
    headerMode = 'double'
    firstProcessCol = doubleFirstProcessCol
    dataStartRow = 2

    let current: ProcessMeta | null = null
    for (let col = firstProcessCol; col < colCount; col++) {
      const topName = toTrimmedString(headerRow1[col])
      const subName = toTrimmedString(headerRow2[col])

      if (topName) {
        current = {
          name: topName,
          startCol: col,
          endCol: col,
          deviceCol: -1,
        }
        processes.push(current)
      } else if (current && subName) {
        current.endCol = col
      }
    }

    for (const proc of processes) {
      proc.deviceCol = findDeviceCol(headerRow2, proc.startCol, proc.endCol)
    }
  } else {
    // 2. 判定标准单行表头：第 1 行存在「<工序名>进站时间」
    let singleFirstProcessCol = -1
    for (let col = 0; col < colCount; col++) {
      const label = toTrimmedString(headerRow1[col])
      if (
        label.length > ENTRY_TIME_KEYWORD.length &&
        label.endsWith(ENTRY_TIME_KEYWORD)
      ) {
        singleFirstProcessCol = col
        break
      }
    }

    if (singleFirstProcessCol >= 0) {
      headerMode = 'single'
      firstProcessCol = singleFirstProcessCol
      dataStartRow = 1

      let current: ProcessMeta | null = null
      for (let col = firstProcessCol; col < colCount; col++) {
        const label = toTrimmedString(headerRow1[col])
        if (!label) continue

        if (
          label.length > ENTRY_TIME_KEYWORD.length &&
          label.endsWith(ENTRY_TIME_KEYWORD)
        ) {
          const procName = label.slice(0, -ENTRY_TIME_KEYWORD.length).trim()
          current = {
            name: procName,
            startCol: col,
            endCol: col,
            deviceCol: -1,
          }
          processes.push(current)
        } else if (current) {
          current.endCol = col
        }
      }

      for (const proc of processes) {
        proc.deviceCol = findDeviceCol(
          headerRow1,
          proc.startCol,
          proc.endCol,
          proc.name,
        )
      }
    } else {
      // 3. 判定无名工序单行表头：第 1 行存在裸「进站时间」（如双行表头删去首行工序名后的变体）
      let anonymousFirstProcessCol = -1
      for (let col = 0; col < colCount; col++) {
        if (toTrimmedString(headerRow1[col]) === ENTRY_TIME_KEYWORD) {
          anonymousFirstProcessCol = col
          break
        }
      }

      if (anonymousFirstProcessCol < 0) return emptyParsedSheet()

      headerMode = 'single-anonymous'
      firstProcessCol = anonymousFirstProcessCol
      dataStartRow = 1

      let current: ProcessMeta | null = null
      for (let col = firstProcessCol; col < colCount; col++) {
        const label = toTrimmedString(headerRow1[col])
        if (!label) continue

        if (label === ENTRY_TIME_KEYWORD) {
          current = {
            name: '',
            startCol: col,
            endCol: col,
            deviceCol: -1,
          }
          processes.push(current)
        } else if (current) {
          current.endCol = col
        }
      }

      for (const proc of processes) {
        proc.deviceCol = findDeviceCol(headerRow1, proc.startCol, proc.endCol)
      }
    }
  }

  if (processes.length === 0) return emptyParsedSheet()

  const publicColumns = findPublicColumns(
    headerRow1,
    headerMode === 'double' ? headerRow2 : undefined,
    firstProcessCol,
  )

  const rows: ParsedRow[] = []
  const lines = new Set<string>()
  const defects = new Set<string>()

  for (let r = dataStartRow; r < sheet.rowCount; r++) {
    const rawRow = sheet.data[r]
    if (!rawRow) continue

    const isAllEmpty = rawRow.every((cell) => toTrimmedString(cell) === '')
    if (isAllEmpty) continue

    const waferId =
      publicColumns.waferIdCol >= 0
        ? toTrimmedString(rawRow[publicColumns.waferIdCol])
        : ''
    const line =
      publicColumns.lineCol >= 0
        ? toTrimmedString(rawRow[publicColumns.lineCol])
        : ''
    const defect =
      publicColumns.defectCol >= 0
        ? toTrimmedString(rawRow[publicColumns.defectCol])
        : ''

    if (line) lines.add(line)
    if (defect) defects.add(defect)

    const devices = processes.map((proc) =>
      proc.deviceCol >= 0 ? toTrimmedString(rawRow[proc.deviceCol]) : '',
    )

    rows.push({ waferId, line, defect, devices })
  }

  if (headerMode === 'single-anonymous') {
    for (let i = 0; i < processes.length; i++) {
      processes[i].name = inferAnonymousProcessName(rows, i)
    }
    deduplicateProcessNames(processes)
  }

  return {
    headerMode,
    publicColumns,
    processes,
    rows,
    lines,
    defects,
  }
}

/**
 * 纯函数过滤：按线别、不良项交集过滤行数据。
 * 满足交换律：filterRows(filterRows(rows, { selectedLines }), { selectedDefects })
 *          === filterRows(filterRows(rows, { selectedDefects }), { selectedLines })
 *          === filterRows(rows, { selectedLines, selectedDefects })
 */
export const filterRows = (
  rows: readonly ParsedRow[],
  criteria: FilterCriteria,
): ParsedRow[] => {
  const { selectedLines, selectedDefects } = criteria
  const lineSet =
    selectedLines !== undefined
      ? new Set(selectedLines.map((item) => item.trim()))
      : null
  const defectSet =
    selectedDefects !== undefined
      ? new Set(selectedDefects.map((item) => item.trim()))
      : null

  if (!lineSet && !defectSet) return [...rows]

  return rows.filter((row) => {
    const lineMatch = lineSet === null || lineSet.has(row.line)
    const defectMatch = defectSet === null || defectSet.has(row.defect)
    return lineMatch && defectMatch
  })
}

/**
 * 按工序列顺序生成统计块：
 * - 普通机台按名称字母升序
 * - 仅当空白数量 > 0 时追加 '(空白)' 行在普通机台之后
 * - total 为当前过滤后记录总数
 */
export const buildProcessStatBlocks = (
  processes: readonly ProcessMeta[],
  rows: readonly ParsedRow[],
  selectedProcessSet?: ReadonlySet<string>,
): ProcessStatBlock[] => {
  if (processes.length === 0 || rows.length === 0) return []

  const blocks: ProcessStatBlock[] = []

  processes.forEach((proc, procIndex) => {
    if (selectedProcessSet && !selectedProcessSet.has(proc.name)) return

    const counts = new Map<string, number>()
    let blankCount = 0

    for (const row of rows) {
      const device = row.devices[procIndex] ?? ''
      if (!device) {
        blankCount += 1
      } else {
        counts.set(device, (counts.get(device) ?? 0) + 1)
      }
    }

    const items: DeviceCountItem[] = Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([device, count]) => ({ device, count }))

    if (blankCount > 0) {
      items.push({ device: BLANK_DEVICE_LABEL, count: blankCount })
    }

    blocks.push({
      processName: proc.name,
      items,
      total: rows.length,
    })
  })

  return blocks
}

/** 将单个统计块转为 2 列矩阵：[工序名, 数量] -> 机台行 -> [总计, 总数] */
const blockToRows = (block: ProcessStatBlock): (string | number)[][] => [
  [block.processName, COUNT_COLUMN_HEADER],
  ...block.items.map((item): [string, number] => [item.device, item.count]),
  [TOTAL_ROW_LABEL, block.total],
]

/**
 * 将工序统计块按指定方向与每组个数排列成二维表格矩阵：
 * - vertical（列优先）：每列纵向堆叠 groupSize 个工序，块间严格空 1 行，列间空 1 列
 * - horizontal（行优先）：按每行 groupSize 个分配到各列，各列内部紧排（块间严格空 1 行，列间空 1 列）
 */
export const layoutBlocksToMatrix = (
  blocks: readonly ProcessStatBlock[],
  layout: LayoutConfig = DEFAULT_LAYOUT,
): (string | number)[][] => {
  if (blocks.length === 0) return []

  const groupSize = normalizeGroupSize(layout)
  const blockMatrices = blocks.map(blockToRows)
  const columnBuckets: (string | number)[][][][] = []

  if (layout.direction === 'horizontal') {
    const numCols = Math.min(groupSize, blockMatrices.length)
    for (let col = 0; col < numCols; col++) {
      columnBuckets.push([])
    }
    blockMatrices.forEach((matrix, index) => {
      columnBuckets[index % numCols].push(matrix)
    })
  } else {
    for (let start = 0; start < blockMatrices.length; start += groupSize) {
      columnBuckets.push(blockMatrices.slice(start, start + groupSize))
    }
  }

  const columnGroups: (string | number)[][][] = columnBuckets.map((slice) => {
    const stacked: (string | number)[][] = []
    slice.forEach((matrix, idx) => {
      if (idx > 0) stacked.push(['', ''])
      stacked.push(...matrix)
    })
    return stacked
  })

  const maxHeight = Math.max(...columnGroups.map((col) => col.length))
  const tableData: (string | number)[][] = Array.from(
    { length: maxHeight },
    () => [],
  )

  columnGroups.forEach((group, groupIndex) => {
    for (let r = 0; r < maxHeight; r++) {
      const pair = group[r] ?? ['', '']
      if (groupIndex > 0) {
        tableData[r].push('', pair[0], pair[1])
      } else {
        tableData[r].push(pair[0], pair[1])
      }
    }
  })

  return tableData
}

/** 把统计块按布局配置转成可展示的 ExcelSheet */
export const generateSheetData = (
  blocks: readonly ProcessStatBlock[],
  sheetName: string,
  layout: LayoutConfig = DEFAULT_LAYOUT,
): ExcelSheet => {
  const sheetData = emptySheet()
  sheetData.name = sheetName

  if (blocks.length === 0) return sheetData

  const tableData = layoutBlocksToMatrix(blocks, layout)
  if (tableData.length === 0) return sheetData

  sheetData.data = tableData
  sheetData.rowCount = tableData.length
  sheetData.colCount = tableData[0].length
  return sheetData
}

const isFullSelection = (
  allOptions: ReadonlySet<string>,
  selected: readonly string[],
): boolean => {
  if (allOptions.size === 0) return true
  if (selected.length < allOptions.size) return false
  const selectedSet = new Set(selected)
  for (const item of allOptions) {
    if (!selectedSet.has(item)) return false
  }
  return true
}

export interface PreviewInput {
  file: ExcelFile | null
  /** 当前选中的工作表下标（越界或未传时回退为 0） */
  sheetIndex?: number
  /** 当前 store 里已有的可选项，用于判断首次加载或刚切换工作表 */
  lines: ReadonlySet<string>
  defects: ReadonlySet<string>
  processes?: readonly string[]
  selectedLines: string[]
  selectedDefects: string[]
  /** 选中的工序名；null 或 undefined 表示尚未初始化（默认全选） */
  selectedProcesses?: string[] | null
  /** 工序块排列方式（默认垂直每列 3 个） */
  layout?: LayoutConfig
}

export interface PreviewResult {
  sheet: ExcelSheet
  /** 当前选定工作表是否识别到可统计的制程列结构 */
  hasProcessStructure: boolean
  allLines: Set<string>
  allDefects: Set<string>
  allProcesses: string[]
  /** 首次加载或切换工作表时要写回的全选；undefined 表示不改动用户选择 */
  nextSelectedLines?: string[]
  nextSelectedDefects?: string[]
  nextSelectedProcesses?: string[]
  /** 表格生成失败时带出原因；此时 sheet 为空，可选项仍然有效 */
  error?: unknown
}

export interface DerivedPreviewInput {
  parsed: ParsedSheet | null
  sheetName: string
  selectedLines: string[]
  selectedDefects: string[]
  selectedProcesses: string[]
  layout?: LayoutConfig
}

/**
 * 基于已缓存的 ParsedSheet 同步派生结果表矩阵：
 * 筛选勾选或切换排布时不再重复执行 parseSheet 扫描原始二维数组。
 */
export const deriveExcelPreview = ({
  parsed,
  sheetName,
  selectedLines,
  selectedDefects,
  selectedProcesses,
  layout = DEFAULT_LAYOUT,
}: DerivedPreviewInput): ExcelSheet => {
  if (!parsed || parsed.processes.length === 0) {
    return { ...emptySheet(), name: sheetName }
  }

  const allProcesses = Array.from(
    new Set(parsed.processes.map((item) => item.name)),
  )

  const hasClearedDimension =
    (parsed.lines.size > 0 && selectedLines.length === 0) ||
    (parsed.defects.size > 0 && selectedDefects.length === 0) ||
    (allProcesses.length > 0 && selectedProcesses.length === 0)

  if (hasClearedDimension) {
    return { ...emptySheet(), name: sheetName }
  }

  const filteredRows = filterRows(parsed.rows, {
    selectedLines: isFullSelection(parsed.lines, selectedLines)
      ? undefined
      : selectedLines,
    selectedDefects: isFullSelection(parsed.defects, selectedDefects)
      ? undefined
      : selectedDefects,
  })
  // 仅对已勾选工序执行统计与排序，保留原始 procIndex 读取 row.devices[procIndex] 以保证下标对齐。
  const selectedProcessSet = new Set(selectedProcesses)
  const blocks = buildProcessStatBlocks(
    parsed.processes,
    filteredRows,
    selectedProcessSet,
  )

  return generateSheetData(blocks, sheetName, layout)
}

/**
 * 预览流水线：选表 → 解析 → 首次加载判定 → 纯函数筛选 → 计数 → 排列成表。
 */
export const buildPreview = ({
  file,
  sheetIndex = 0,
  lines,
  defects,
  selectedLines,
  selectedDefects,
  selectedProcesses = null,
  layout = DEFAULT_LAYOUT,
}: PreviewInput): PreviewResult => {
  const result: PreviewResult = {
    sheet: emptySheet(),
    hasProcessStructure: false,
    allLines: new Set<string>(),
    allDefects: new Set<string>(),
    allProcesses: [],
  }

  if (!file || file.sheets.length === 0) return result

  const safeIndex =
    sheetIndex >= 0 && sheetIndex < file.sheets.length ? sheetIndex : 0
  const targetSheetData = file.sheets[safeIndex]
  const parsed = parseSheet(targetSheetData)

  const allProcesses = Array.from(
    new Set(parsed.processes.map((item) => item.name)),
  )

  result.hasProcessStructure = parsed.processes.length > 0
  result.allLines = parsed.lines
  result.allDefects = parsed.defects
  result.allProcesses = allProcesses

  if (!result.hasProcessStructure) return result

  const isFirstLoad =
    lines.size === 0 &&
    defects.size === 0 &&
    selectedLines.length === 0 &&
    selectedDefects.length === 0

  if (isFirstLoad) {
    if (parsed.lines.size > 0)
      result.nextSelectedLines = Array.from(parsed.lines)
    if (parsed.defects.size > 0)
      result.nextSelectedDefects = Array.from(parsed.defects)
  }

  const shouldInitProcesses =
    (isFirstLoad || selectedProcesses === null) && allProcesses.length > 0
  if (shouldInitProcesses) {
    result.nextSelectedProcesses = allProcesses
  }

  const effectiveLines = isFirstLoad ? Array.from(parsed.lines) : selectedLines
  const effectiveDefects = isFirstLoad
    ? Array.from(parsed.defects)
    : selectedDefects
  const effectiveProcesses = shouldInitProcesses
    ? allProcesses
    : (selectedProcesses ?? allProcesses)

  const hasClearedDimension =
    (parsed.lines.size > 0 && effectiveLines.length === 0) ||
    (parsed.defects.size > 0 && effectiveDefects.length === 0) ||
    (allProcesses.length > 0 && effectiveProcesses.length === 0)

  if (hasClearedDimension) {
    result.sheet = { ...emptySheet(), name: targetSheetData.name }
    return result
  }

  try {
    const filteredRows = filterRows(parsed.rows, {
      selectedLines: isFullSelection(parsed.lines, effectiveLines)
        ? undefined
        : effectiveLines,
      selectedDefects: isFullSelection(parsed.defects, effectiveDefects)
        ? undefined
        : effectiveDefects,
    })
    // 数据处理阶段始终基于完整工序列表生成全部工序块，保证 ParsedRow.devices 下标严格对齐；
    // 工序勾选仅决定哪些工序块合并进最终输出矩阵。
    const allBlocks = buildProcessStatBlocks(parsed.processes, filteredRows)
    const selectedProcessSet = new Set(effectiveProcesses)
    const blocks = allBlocks.filter((block) =>
      selectedProcessSet.has(block.processName),
    )
    result.sheet = generateSheetData(blocks, targetSheetData.name, layout)
  } catch (error) {
    result.error = error
  }

  return result
}
