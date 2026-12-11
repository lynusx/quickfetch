import { useCallback, useState } from 'react'

import type { ExcelFile } from '../types'
import { useExcelHistoryStore } from '../stores/excelHistoryStore'
import { useExcelSessionStore } from '../stores/excelSessionStore'
import { useToast } from '@/hooks/useToast'
import { formatFileSize } from '@/utils/common'

type ParseOutcome =
  | { ok: true; file: ExcelFile }
  | { ok: false; message: string }

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** 防止原生文件选择框打开期间重复触发弹窗，不污染界面解析加载态 */
let pickingDialog = false

export const useExcelUpload = () => {
  const [uploadError, setUploadError] = useState<string | null>(null)
  const isProcess = useExcelSessionStore((state) => state.isProcess)
  const setProcessing = useExcelSessionStore((state) => state.setProcessing)
  const openWorkbook = useExcelSessionStore((state) => state.openWorkbook)
  const beginOperation = useExcelSessionStore((state) => state.beginOperation)
  const isCurrentOperation = useExcelSessionStore(
    (state) => state.isCurrentOperation,
  )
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
      // openWorkbook 内部单次 parseSheet 并同步初始化全选快照，消除重复解析与 1 帧闪旧表
      const initialFilter = openWorkbook(parsedFile)
      void useExcelHistoryStore.getState().save({
        id: parsedFile.id,
        fileName: parsedFile.name,
        size: parsedFile.size,
        createdAt: Date.now(),
        sheets: parsedFile.sheets,
        filter: initialFilter,
      })
    },
    [openWorkbook],
  )

  const uploadFile = async (file: File) => {
    if (useExcelSessionStore.getState().isProcess) return

    const hasActiveFile = Boolean(useExcelSessionStore.getState().file)
    const validationError = validateFile(file)
    if (validationError) {
      if (hasActiveFile) {
        showToast('替换失败', validationError, 'error')
      } else {
        setUploadError(validationError)
      }
      return
    }

    const seq = beginOperation()
    setProcessing(true)
    setUploadError(null)

    try {
      const outcome = await processExcelFile(file)
      if (!isCurrentOperation(seq)) return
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
      if (isCurrentOperation(seq)) setProcessing(false)
    }
  }

  const pickFile = async () => {
    if (pickingDialog || useExcelSessionStore.getState().isProcess) return

    const hasActiveFile = Boolean(useExcelSessionStore.getState().file)
    pickingDialog = true

    let filePath: string | null = null
    try {
      filePath = await window.electronAPI.pickExcel()
    } finally {
      pickingDialog = false
    }

    if (!filePath) return

    const seq = beginOperation()
    setProcessing(true)
    setUploadError(null)

    try {
      const picked = await window.electronAPI.readExcelFile(filePath)
      if (!isCurrentOperation(seq)) return

      commitParsedFile({
        id: Date.now().toString() + Math.random().toString(36).slice(2, 11),
        name: picked.name,
        size: formatFileSize(picked.size),
        uploadTime: new Date().toLocaleString('zh-CN'),
        status: 'completed',
        sheets: picked.sheets,
      })
    } catch (error) {
      if (!isCurrentOperation(seq)) return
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
      if (isCurrentOperation(seq)) setProcessing(false)
    }
  }

  return {
    isProcess,
    uploadError,
    uploadFile,
    pickFile,
  }
}
