import { useCallback } from 'react'

import { buildExcelExportFileName } from '../../../../shared/excelExport'
import type { ExcelSheet } from '../types'

const toExportRows = (
  data: ExcelSheet['data'],
): (string | number | null | undefined)[][] =>
  data.map((row) =>
    row.map((cell) => {
      if (cell === null || cell === undefined) return ''
      if (typeof cell === 'number' || typeof cell === 'string') return cell
      return String(cell)
    }),
  )

export const useExcelOperations = () => {
  const copyToClipboard = useCallback(async (sheet: ExcelSheet) => {
    // 不可用时必须失败，否则界面会误报「已复制」
    if (!navigator.clipboard || !window.isSecureContext) {
      throw new Error('当前环境不支持剪贴板，请使用「导出 Excel」')
    }

    try {
      // 将数据转换为制表符分割的文本格式
      const rows = sheet.data.map((row) => row.join('\t'))
      const textContent = [...rows].join('\n')

      await navigator.clipboard.writeText(textContent)

      return true
    } catch (error) {
      console.error('复制到剪切板时出错:', error)
      throw new Error('复制失败，请重试')
    }
  }, [])

  // 导出为带样式的 Excel 文件（由主进程 ExcelJS 生成并原子落盘）
  const exportToExcel = useCallback(async (sheet: ExcelSheet) => {
    try {
      if (sheet.data.length === 0) {
        throw new Error(`${sheet.name}没有可导出的数据`)
      }

      const fullFilename = buildExcelExportFileName(sheet.name)

      const savedPath = await window.electronAPI.saveExcel({
        defaultName: fullFilename,
        rows: toExportRows(sheet.data),
        sheetName: '解析结果',
      })

      // 用户取消保存
      if (!savedPath) return null

      return savedPath
    } catch (error) {
      console.error('导出 Excel 文件时出错:', error)
      throw error instanceof Error && error.message
        ? error
        : new Error('导出失败，请重试')
    }
  }, [])

  return {
    copyToClipboard,
    exportToExcel,
  }
}
