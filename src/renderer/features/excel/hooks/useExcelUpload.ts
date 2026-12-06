import { useCallback, useState } from 'react'

import type { ExcelFile } from '../types'
import { parseSheet } from '../pipeline'
import { useExcelHistoryStore } from '../stores/excelHistoryStore'
import { useExcelStore } from '../stores/excelStore'
import { useSheetFilterStore } from '../stores/sheetFilterStore'
import { useToast } from '@/hooks/useToast'
import { formatFileSize } from '@/utils/common'

type ParseOutcome =
  { ok: true; file: ExcelFile } | { ok: false; message: string }

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** 防止原生文件选择框打开期间重复触发弹窗，不污染界面解析加载态 */
let pickingDialog = false

export const useExcelUpload = () => {
  const [uploadError, setUploadError] = useState<string | null>(null)
  const isProcess = useExcelStore((state) => state.isProcess)
  const setIsProcess = useExcelStore((state) => state.setIsProcess)
  const setFile = useExcelStore((state) => state.setFile)
  const resetFilters = useSheetFilterStore((state) => state.reset)
  const { showToast } = useToast()

  const validateFile = (file: File): string | null => {
    if (/\.xls$/i.test(file.name)) {
      return '暂不支持旧版 .xls 格式，请先在 Excel 或 WPS 中另存为 .xlsx 后再上传。'
    }

    if (file.type !== XLSX_MIME && !/\.xlsx$/i.test(file.name)) {
      return '不支持的文件格式，请上传 .xlsx 格式的 Excel 文件。'
    }

    return null
  }

  const processExcelFile = useCallback(
    async (file: File): Promise<ParseOutcome> => {
      try {
        const buffer = await file.arrayBuffer()
        const sheets = await window.electronAPI.readExcel({
          data: new Uint8Array(buffer),
        })

        return {
          ok: true,
          file: {
            id: Date.now().toString() + Math.random().toString(36).slice(2, 11),
            file,
            name: file.name,
            size: formatFileSize(file.size),
            uploadTime: new Date().toLocaleString('zh-CN'),
            status: 'completed',
            sheets,
          },
        }
      } catch (error) {
        return {
          ok: false,
          message:
            error instanceof Error && error.message
              ? `无法解析「${file.name}」：${error.message}`
              : `无法解析「${file.name}」，请确认文件未损坏。`,
        }
      }
    },
    [],
  )

  const commitParsedFile = useCallback(
    (parsedFile: ExcelFile) => {
      // 换文件后清空上一份文件的筛选，让新文件重新全选
      resetFilters()
      setFile(parsedFile)

      const firstSheet = parsedFile.sheets[0]
      const parsed = firstSheet ? parseSheet(firstSheet) : null
      void useExcelHistoryStore.getState().save({
        id: parsedFile.id,
        fileName: parsedFile.name,
        size: parsedFile.size,
        createdAt: Date.now(),
        sheets: parsedFile.sheets,
        filter: {
          sheetIndex: 0,
          selectedLines: parsed ? Array.from(parsed.lines) : [],
          selectedDefects: parsed ? Array.from(parsed.defects) : [],
          selectedProcesses: parsed
            ? Array.from(new Set(parsed.processes.map((item) => item.name)))
            : [],
        },
      })
    },
    [resetFilters, setFile],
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

      commitParsedFile(outcome.file)
    } finally {
      setIsProcess(false)
    }
  }

  const pickFile = async () => {
    if (pickingDialog || useExcelStore.getState().isProcess) return

    const hasActiveFile = Boolean(useExcelStore.getState().file)
    pickingDialog = true

    let filePath: string | null = null
    try {
      filePath = await window.electronAPI.pickExcel()
    } finally {
      pickingDialog = false
    }

    if (!filePath) return

    setIsProcess(true)
    setUploadError(null)

    try {
      const picked = await window.electronAPI.readExcelFile(filePath)

      commitParsedFile({
        id: Date.now().toString() + Math.random().toString(36).slice(2, 11),
        name: picked.name,
        size: formatFileSize(picked.size),
        uploadTime: new Date().toLocaleString('zh-CN'),
        status: 'completed',
        sheets: picked.sheets,
      })
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? `无法解析所选文件：${error.message}`
          : '无法解析所选文件，请确认文件未损坏。'
      if (hasActiveFile) {
        showToast('替换失败，已保留当前工作簿', message, 'error')
      } else {
        setUploadError(message)
      }
    } finally {
      setIsProcess(false)
    }
  }

  return {
    isProcess,
    uploadError,
    setIsProcess,
    uploadFile,
    pickFile,
  }
}
