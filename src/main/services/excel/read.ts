import ExcelJS from 'exceljs'

import type { ExcelSheetData } from '../../../shared/ipc'

const extractValueText = (value: unknown): string => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  if (value instanceof Date) {
    return value.toISOString()
  }
  if (typeof value === 'object') {
    if (
      'richText' in value &&
      Array.isArray((value as { richText?: unknown }).richText)
    ) {
      return (value as { richText: Array<{ text?: string }> }).richText
        .map((part) => part.text ?? '')
        .join('')
    }
    if ('result' in value) {
      return extractValueText((value as { result?: unknown }).result)
    }
    // ExcelJS 超链接单元格的 text 可能是 RichText / number / Date / string，递归提取避免丢值
    if ('text' in value) {
      return extractValueText((value as { text?: unknown }).text)
    }
  }
  return ''
}

const extractCellText = (cell: ExcelJS.Cell): string => {
  // 合并单元格仅在左上角主单元格保留值，其余位置置空，与表头分组解析契约一致
  if (cell.isMerged && cell.master !== cell) return ''

  return extractValueText(cell.value)
}

/**
 * 使用 ExcelJS 解析 `.xlsx` 二进制为二维字符串矩阵，供渲染层纯逻辑管线消费。
 * 使用 `findRow` / `findCell` 避免对带格式空白行列实例化百万级 Cell 对象导致 OOM，
 * 并自动裁剪末尾全空行与全空列。
 */
export const readExcelBuffer = async (
  data: Uint8Array | Buffer,
): Promise<ExcelSheetData[]> => {
  const workbook = new ExcelJS.Workbook()
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data)
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer)

  return workbook.worksheets.map((worksheet) => {
    const rawRowCount = worksheet.rowCount
    const rawRows: string[][] = []
    let maxCol = 0
    let lastNonEmptyRow = 0

    for (let r = 1; r <= rawRowCount; r++) {
      const row = worksheet.findRow(r)
      if (!row) {
        rawRows.push([])
        continue
      }

      const rowColCount = row.cellCount
      const cells: string[] = []
      let rowLastNonEmpty = 0

      for (let c = 1; c <= rowColCount; c++) {
        const cell = row.findCell(c)
        const text = cell ? extractCellText(cell) : ''
        cells.push(text)
        if (text !== '') rowLastNonEmpty = c
      }

      if (rowLastNonEmpty > 0) {
        lastNonEmptyRow = r
        if (rowLastNonEmpty > maxCol) maxCol = rowLastNonEmpty
        rawRows.push(cells.slice(0, rowLastNonEmpty))
      } else {
        rawRows.push([])
      }
    }

    const rows: string[][] = new Array<string[]>(lastNonEmptyRow)
    for (let r = 0; r < lastNonEmptyRow; r++) {
      const source = rawRows[r]
      const padded = new Array<string>(maxCol)
      for (let c = 0; c < maxCol; c++) {
        padded[c] = c < source.length ? source[c] : ''
      }
      rows[r] = padded
    }

    return {
      name: worksheet.name,
      data: rows,
      rowCount: lastNonEmptyRow,
      colCount: maxCol,
    }
  })
}
