import { useCallback, useState } from 'react'
import * as XLSX from 'xlsx'

import type { ExcelFile, ExcelSheet } from '../types'
import { parseSheet } from '../pipeline'
import { useExcelHistoryStore } from '../stores/excelHistoryStore'
import { useExcelStore } from '../stores/excelStore'
import { useSheetFilterStore } from '../stores/sheetFilterStore'
import { useToast } from '@/hooks/useToast'
import { formatFileSize } from '@/utils/common'

type ParseOutcome =
  { ok: true; file: ExcelFile } | { ok: false; message: string }

export const useExcelUpload = () => {
  const [uploadError, setUploadError] = useState<string | null>(null)
  const isProcess = useExcelStore((state) => state.isProcess)
  const setIsProcess = useExcelStore((state) => state.setIsProcess)
  const setFile = useExcelStore((state) => state.setFile)
  const resetFilters = useSheetFilterStore((state) => state.reset)
  const { showToast } = useToast()

  const validateFile = (file: File): string | null => {
    const allowedTypes = [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // .xlsx
      'application/vnd.ms-excel', // .xls
    ]

    if (
      !allowedTypes.includes(file.type) &&
      !file.name.match(/\.(xlsx|xls)$/i)
    ) {
      return '不支持的文件格式，请上传 .xlsx 或 .xls 格式的 Excel 文件。'
    }

    return null
  }

  const processExcelFile = useCallback(
    async (file: File): Promise<ParseOutcome> => {
      return new Promise((resolve) => {
        const reader = new FileReader()

        reader.onload = (e) => {
          try {
            const data = new Uint8Array(e.target?.result as ArrayBuffer)
            const workbook = XLSX.read(data, { type: 'array' })

            const sheets: ExcelSheet[] = workbook.SheetNames.map(
              (sheetName) => {
                const worksheet = workbook.Sheets[sheetName]
                const jsonData = XLSX.utils.sheet_to_json(worksheet, {
                  header: 1,
                  defval: '',
                  raw: false,
                }) as ExcelSheet['data']

                return {
                  name: sheetName,
                  data: jsonData,
                  rowCount: jsonData.length,
                  colCount:
                    jsonData.length > 0
                      ? Math.max(...jsonData.map((row) => row.length))
                      : 0,
                }
              },
            )

            resolve({
              ok: true,
              file: {
                id:
                  Date.now().toString() +
                  Math.random().toString(36).slice(2, 11),
                file,
                name: file.name,
                size: formatFileSize(file.size),
                uploadTime: new Date().toLocaleString('zh-CN'),
                status: 'completed',
                sheets,
              },
            })
          } catch (error) {
            resolve({
              ok: false,
              message:
                error instanceof Error && error.message
                  ? `无法解析「${file.name}」：${error.message}`
                  : `无法解析「${file.name}」，请确认文件未损坏。`,
            })
          }
        }

        reader.onerror = () => {
          resolve({
            ok: false,
            message: `读取「${file.name}」失败，请检查文件权限后重试。`,
          })
        }

        reader.readAsArrayBuffer(file)
      })
    },
    [],
  )

  const uploadFile = async (file: File) => {
    if (useExcelStore.getState().isProcess) return

    const hasActiveFile = Boolean(useExcelStore.getState().file)
    const validationError = validateFile(file)
    if (validationError) {
      // 首次上传失败由引导卡片内 Callout 承接，不重复弹 Toast；替换已有工作簿失败走 Toast
      if (hasActiveFile) {
        showToast('替换失败', validationError, 'error')
      } else {
        setUploadError(validationError)
      }
      return
    }

    setIsProcess(true)
    setUploadError(null)

    try {
      const outcome = await processExcelFile(file)
      if (!outcome.ok) {
        if (hasActiveFile) {
          showToast('替换失败，已保留当前工作簿', outcome.message, 'error')
        } else {
          setUploadError(outcome.message)
        }
        return
      }

      // 换文件后清空上一份文件的筛选，让新文件重新全选
      resetFilters()
      setFile(outcome.file)

      const firstSheet = outcome.file.sheets[0]
      const parsed = firstSheet ? parseSheet(firstSheet) : null
      void useExcelHistoryStore.getState().save({
        id: outcome.file.id,
        fileName: outcome.file.name,
        size: outcome.file.size,
        createdAt: Date.now(),
        sheets: outcome.file.sheets,
        filter: {
          sheetIndex: 0,
          selectedLines: parsed ? Array.from(parsed.lines) : [],
          selectedDefects: parsed ? Array.from(parsed.defects) : [],
          selectedProcesses: parsed
            ? Array.from(new Set(parsed.processes.map((item) => item.name)))
            : [],
        },
      })
    } finally {
      setIsProcess(false)
    }
  }

  return {
    isProcess,
    uploadError,
    setIsProcess,
    uploadFile,
  }
}
