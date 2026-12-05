import ExcelJS from 'exceljs'

import type { ExcelSheetData } from '../../../shared/ipc'

const extractCellText = (cell: ExcelJS.Cell): string => {
  // 合并单元格仅在左上角主单元格保留值，其余位置置空，与表头分组解析契约一致
  if (cell.isMerged && cell.master !== cell) return ''

  const value = cell.value
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  if (value instanceof Date) {
    return value.toISOString()
  }
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? '').join('')
    }
    if ('result' in value) {
      const result = value.result
      if (result === null || result === undefined) return ''
      if (result instanceof Date) return result.toISOString()
      if (typeof result === 'object') return ''
      return String(result)
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text
    }
  }
  return ''
}

/**
 * 使用 ExcelJS 解析 `.xlsx` 二进制为二维字符串矩阵，供渲染层纯逻辑管线消费。
 */
export const readExcelBuffer = async (
  data: Uint8Array | Buffer,
): Promise<ExcelSheetData[]> => {
  const workbook = new ExcelJS.Workbook()
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data)
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer)

  return workbook.worksheets.map((worksheet) => {
    const rowCount = worksheet.rowCount
    const colCount = worksheet.columnCount
    const rows: string[][] = []

    for (let r = 1; r <= rowCount; r++) {
      const row = worksheet.getRow(r)
      const cells = new Array<string>(colCount)
      for (let c = 1; c <= colCount; c++) {
        cells[c - 1] = extractCellText(row.getCell(c))
      }
      rows.push(cells)
    }

    return {
      name: worksheet.name,
      data: rows,
      rowCount,
      colCount,
    }
  })
}
