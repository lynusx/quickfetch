/** Excel 导出与预览共用的行语义常量与默认文件名生成 */

export const COUNT_COLUMN_HEADER = '数量'
export const TOTAL_ROW_LABEL = '总计'

const ILLEGAL_FILENAME_CHARS = /[<>:"/\\|?*]/g

const pad2 = (value: number): string => String(value).padStart(2, '0')

const sanitizeFileNameSegment = (raw: string): string => {
  let cleaned = ''
  for (const ch of raw.trim()) {
    cleaned += ch.charCodeAt(0) < 32 ? '_' : ch
  }
  return (
    cleaned.replace(ILLEGAL_FILENAME_CHARS, '_').replace(/^\.+|\.+$/g, '') ||
    'sheet'
  )
}

/**
 * 生成本地时间导出文件名：`{sheet}-{YYYYMMDD}-{HHmmss}.xlsx`
 * 自动清理工作表名中的 Windows 非法路径字符。
 */
export const buildExcelExportFileName = (
  sheetName: string,
  now: Date = new Date(),
): string => {
  const safeSheet = sanitizeFileNameSegment(sheetName)

  const datePart = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`
  const timePart = `${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`

  return `${safeSheet}-${datePart}-${timePart}.xlsx`
}
