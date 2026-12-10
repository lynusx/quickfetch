import ExcelJS from 'exceljs'

import {
  COUNT_COLUMN_HEADER,
  TOTAL_ROW_LABEL,
} from '../../../shared/excelExport'

const FONT_NAME = 'Microsoft YaHei'
const FONT_SIZE = 10
const TEXT_COLOR = 'FF212529'
const HEADER_BG = 'FFF8F9FA'
const ROW_BORDER_COLOR = 'FFDEE2E6'
const TOTAL_TOP_BORDER_COLOR = 'FFCED4DA'

const DATA_ROW_HEIGHT = 22
const SPACER_ROW_HEIGHT = 10
const SPACER_COL_WIDTH = 2.5
const NAME_COL_MIN_WIDTH = 10
const NAME_COL_MAX_WIDTH = 50
const NAME_COL_PADDING = 4
const VALUE_COL_MIN_WIDTH = 8
const VALUE_COL_MAX_WIDTH = 24
const VALUE_COL_PADDING = 3

const NUMBER_FORMAT = '#,##0'

const BASE_FONT: Partial<ExcelJS.Font> = {
  name: FONT_NAME,
  size: FONT_SIZE,
  color: { argb: TEXT_COLOR },
}

const BOLD_FONT: Partial<ExcelJS.Font> = {
  ...BASE_FONT,
  bold: true,
}

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: HEADER_BG },
}

const ROW_BOTTOM_BORDER: Partial<ExcelJS.Borders> = {
  bottom: { style: 'thin', color: { argb: ROW_BORDER_COLOR } },
}

const HEADER_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: ROW_BORDER_COLOR } },
  bottom: { style: 'thin', color: { argb: ROW_BORDER_COLOR } },
}

const TOTAL_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: TOTAL_TOP_BORDER_COLOR } },
  bottom: { style: 'thin', color: { argb: ROW_BORDER_COLOR } },
}

export type ExportCellValue = string | number | null | undefined

const toCellText = (value: ExportCellValue): string => {
  if (value === null || value === undefined) return ''
  return String(value).trim()
}

/** 计算单元格显示宽度：ASCII 计 1，中文等宽字符计 2 */
export const measureDisplayWidth = (text: string): number => {
  let width = 0
  for (const ch of text) {
    width += (ch.codePointAt(0) ?? 0) <= 0x7f ? 1 : 2
  }
  return width
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max)

const normalizeCellValue = (value: ExportCellValue): string | number | null => {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return String(value)
}

/**
 * 将解析后的二维工序块矩阵渲染为与 App 浅色主题视觉对齐的 `.xlsx` 二进制。
 */
export const buildStyledExcelBuffer = async (
  rows: readonly (readonly ExportCellValue[])[],
  sheetName = '解析结果',
): Promise<Buffer> => {
  const workbook = new ExcelJS.Workbook()
  const worksheet = workbook.addWorksheet(sheetName)

  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0)
  const colMaxWidths = new Array<number>(colCount).fill(0)

  for (let r = 0; r < rows.length; r++) {
    const rawRow = rows[r] ?? []
    const excelRow = worksheet.getRow(r + 1)
    const isSpacerRow = rawRow.every((cell) => toCellText(cell) === '')

    if (isSpacerRow) {
      excelRow.height = SPACER_ROW_HEIGHT
      continue
    }

    excelRow.height = DATA_ROW_HEIGHT

    for (let c = 0; c < colCount; c++) {
      const mod = c % 3
      if (mod === 2) continue

      const pairStart = c - mod
      const leftText = toCellText(rawRow[pairStart])
      const rightText = toCellText(rawRow[pairStart + 1])

      // 某列下方空白补齐区：保持透明无边框
      if (leftText === '' && rightText === '') continue

      const cellValue = normalizeCellValue(rawRow[c])
      const cell = excelRow.getCell(c + 1)
      cell.value = cellValue

      const displayText =
        typeof cellValue === 'number'
          ? cellValue.toLocaleString('en-US')
          : toCellText(cellValue)
      const displayWidth = measureDisplayWidth(displayText)
      if (displayWidth > colMaxWidths[c]) {
        colMaxWidths[c] = displayWidth
      }

      const isValueCol = mod === 1
      const isBlockHeader = leftText !== '' && rightText === COUNT_COLUMN_HEADER
      const isBlockTotal = leftText === TOTAL_ROW_LABEL && rightText !== ''

      cell.alignment = {
        vertical: 'middle',
        horizontal: isValueCol ? 'right' : 'left',
      }

      if (isBlockHeader) {
        cell.font = BOLD_FONT
        cell.fill = HEADER_FILL
        cell.border = HEADER_BORDER
      } else if (isBlockTotal) {
        cell.font = BOLD_FONT
        cell.border = TOTAL_BORDER
        if (isValueCol && typeof cellValue === 'number') {
          cell.numFmt = NUMBER_FORMAT
        }
      } else {
        cell.font = BASE_FONT
        cell.border = ROW_BOTTOM_BORDER
        if (isValueCol && typeof cellValue === 'number') {
          cell.numFmt = NUMBER_FORMAT
        }
      }
    }
  }

  for (let c = 0; c < colCount; c++) {
    const column = worksheet.getColumn(c + 1)
    const mod = c % 3
    if (mod === 2) {
      column.width = SPACER_COL_WIDTH
    } else if (mod === 1) {
      column.width = clamp(
        colMaxWidths[c] + VALUE_COL_PADDING,
        VALUE_COL_MIN_WIDTH,
        VALUE_COL_MAX_WIDTH,
      )
    } else {
      column.width = clamp(
        colMaxWidths[c] + NAME_COL_PADDING,
        NAME_COL_MIN_WIDTH,
        NAME_COL_MAX_WIDTH,
      )
    }
  }

  const output = await workbook.xlsx.writeBuffer()
  return Buffer.from(output)
}
