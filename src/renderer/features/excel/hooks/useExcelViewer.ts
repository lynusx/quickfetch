import { useCallback, useEffect, useRef, useState } from 'react'

import { selectPreferences, useSettingsStore } from '@/features/settings'
import { useToast } from '@/hooks/useToast'
import { showExportSuccessNotification } from '../components/export-success-notification'
import { buildPreview } from '../pipeline'
import { useExcelOperations } from './useExcelOperations'
import { useExcelHistoryStore } from '../stores/excelHistoryStore'
import { useExcelStore } from '../stores/excelStore'
import { useSheetFilterStore } from '../stores/sheetFilterStore'

import type { ExcelSheet } from '../types'

const COPIED_FEEDBACK_MS = 1500
const FILTER_SYNC_DEBOUNCE_MS = 400

export const useExcelViewer = () => {
  const { showToast } = useToast()
  const [isCopy, setIsCopy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [isExport, setIsExport] = useState(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const { copyToClipboard, exportToExcel } = useExcelOperations()
  const { setSheet, file } = useExcelStore()
  const preferences = useSettingsStore(selectPreferences)
  const layoutDirection = preferences.excelLayoutDirection
  const layoutGroupSize = preferences.excelLayoutGroupSize
  const {
    sheetIndex,
    lines,
    defects,
    selectedLines,
    selectedDefects,
    setLines,
    setDefects,
    setSelectedLines,
    setSelectedDefects,
  } = useSheetFilterStore()

  const lastSyncedFileIdRef = useRef<string | null>(null)
  const lastSyncedFilterKeyRef = useRef<string>('')

  useEffect(() => {
    if (!file) {
      lastSyncedFileIdRef.current = null
      lastSyncedFilterKeyRef.current = ''
      return
    }

    const filterKey = JSON.stringify({
      sheetIndex,
      selectedLines,
      selectedDefects,
    })

    // 切换文件或从历史恢复时的首次状态不触发多余回写
    if (lastSyncedFileIdRef.current !== file.id) {
      lastSyncedFileIdRef.current = file.id
      lastSyncedFilterKeyRef.current = filterKey
      return
    }

    if (filterKey === lastSyncedFilterKeyRef.current) return

    const fileId = file.id
    const timer = setTimeout(() => {
      lastSyncedFilterKeyRef.current = filterKey
      void useExcelHistoryStore.getState().updateFilter(fileId, {
        sheetIndex,
        selectedLines,
        selectedDefects,
      })
    }, FILTER_SYNC_DEBOUNCE_MS)

    return () => clearTimeout(timer)
  }, [file, sheetIndex, selectedLines, selectedDefects])

  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    },
    [],
  )

  // 处理复制操作
  const handleCopyToClipboard = async (sheet: ExcelSheet) => {
    try {
      setIsCopy(true)
      await copyToClipboard(sheet)
      setCopied(true)
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = setTimeout(() => {
        setCopied(false)
        copiedTimerRef.current = null
      }, COPIED_FEEDBACK_MS)
    } catch (error) {
      showToast(
        '复制失败',
        error instanceof Error ? error.message : '请重试',
        'error',
      )
    } finally {
      setIsCopy(false)
    }
  }

  // 处理导出操作
  const handleExportToExcel = async (sheet: ExcelSheet) => {
    try {
      setIsExport(true)
      const savedPath = await exportToExcel(sheet)
      if (savedPath) {
        showExportSuccessNotification(sheet.name, savedPath)
      }
    } catch (error) {
      showToast(
        '导出失败',
        error instanceof Error ? error.message : '请重试',
        'error',
      )
    } finally {
      setIsExport(false)
    }
  }

  // 生成预览数据。选表、解析、首次加载与筛选规则都在 pipeline 里，这里只负责写回 store
  const generateSheetDate = useCallback(() => {
    const result = buildPreview({
      file,
      sheetIndex,
      lines,
      defects,
      selectedLines,
      selectedDefects,
      layout: {
        direction: layoutDirection,
        groupSize: layoutGroupSize,
      },
    })

    setLines(result.allLines)
    setDefects(result.allDefects)

    if (result.nextSelectedLines) setSelectedLines(result.nextSelectedLines)
    if (result.nextSelectedDefects)
      setSelectedDefects(result.nextSelectedDefects)

    setSheet(result.sheet, result.hasProcessStructure)

    if (result.error) {
      console.error('生成预览数据失败:', result.error)
    }
  }, [
    file,
    sheetIndex,
    lines,
    defects,
    selectedLines,
    selectedDefects,
    layoutDirection,
    layoutGroupSize,
    setLines,
    setDefects,
    setSelectedLines,
    setSelectedDefects,
    setSheet,
  ])

  return {
    generateSheetDate,
    handleCopyToClipboard,
    handleExportToExcel,
    isCopy,
    copied,
    isExport,
  }
}
