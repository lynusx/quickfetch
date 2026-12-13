import { useEffect } from 'react'
import { Group, Stack, Text } from '@mantine/core'
import { useShallow } from 'zustand/react/shallow'

import {
  HistoryDrawer,
  formatHistoryTime,
} from '@/components/history-drawer'
import { useSettingsStore } from '@/features/settings/settingsStore'
import { useToast } from '@/hooks/useToast'
import { toErrorMessage } from '@/utils/error'
import { DEFAULT_HISTORY_LIMIT } from '@shared/historyLimit'
import type { ExcelHistoryItem } from '@shared/ipc'
import { useExcelHistoryStore } from '../stores/excelHistoryStore'
import { useExcelSessionStore } from '../stores/excelSessionStore'

/**
 * Excel 解析历史面板 adapter：绑定 `useExcelHistoryStore` 与工作簿会话恢复。
 */
const ExcelHistoryPanel = () => {
  const { showToast } = useToast()
  const limit = useSettingsStore(
    (state) => state.settings?.excelHistoryLimit ?? DEFAULT_HISTORY_LIMIT,
  )
  const activeId = useExcelSessionStore((state) => state.file?.id ?? null)
  const isProcess = useExcelSessionStore((state) => state.isProcess)
  const restoreWorkbook = useExcelSessionStore((state) => state.restoreWorkbook)
  const setProcessing = useExcelSessionStore((state) => state.setProcessing)
  const beginOperation = useExcelSessionStore((state) => state.beginOperation)
  const isCurrentOperation = useExcelSessionStore(
    (state) => state.isCurrentOperation,
  )

  const {
    items,
    loaded,
    loading,
    error,
    loadingRecordId,
    load,
    rename,
    remove,
    clear,
    setLoadingRecord,
  } = useExcelHistoryStore(
    useShallow((state) => ({
      items: state.items,
      loaded: state.loaded,
      loading: state.loading,
      error: state.error,
      loadingRecordId: state.loadingRecordId,
      load: state.load,
      rename: state.rename,
      remove: state.remove,
      clear: state.clear,
      setLoadingRecord: state.setLoadingRecord,
    })),
  )

  useEffect(() => {
    if (!loaded) void load()
  }, [loaded, load])

  const handleRestore = async (item: ExcelHistoryItem): Promise<boolean> => {
    if (loadingRecordId || isProcess) return false

    const seq = beginOperation()
    setLoadingRecord(item.id)
    setProcessing(true)
    try {
      const record = await window.electronAPI.loadExcelHistory(item.id)
      if (!isCurrentOperation(seq)) return false
      if (!record) {
        showToast('恢复失败', '该解析记录文件已丢失或损坏', 'error')
        void load(true)
        return false
      }

      restoreWorkbook(
        {
          id: record.id,
          name: record.fileName,
          customName: record.name,
          size: record.size,
          uploadTime: new Date(record.createdAt).toLocaleString('zh-CN'),
          status: 'completed',
          sheets: record.sheets,
        },
        record.filter,
      )
      return true
    } catch (cause) {
      if (isCurrentOperation(seq)) {
        showToast('恢复失败', toErrorMessage(cause, '读取解析记录失败'), 'error')
      }
      return false
    } finally {
      setLoadingRecord(null)
      if (isCurrentOperation(seq)) setProcessing(false)
    }
  }

  const handleClear = (): void => {
    clear()
      .then(() => showToast('已清空历史', '全部 Excel 解析记录已删除', 'info'))
      .catch((cause: unknown) =>
        showToast('清空失败', toErrorMessage(cause, '清空历史失败'), 'error'),
      )
  }

  const disabledReason = isProcess ? '正在解析工作簿，请稍候' : null

  return (
    <HistoryDrawer
      title="解析历史"
      items={items}
      limit={limit}
      loading={loading}
      error={error}
      activeId={activeId}
      restoringId={loadingRecordId}
      disabledReason={disabledReason}
      emptyDescription="上传并解析 Excel 文件后，记录会自动保存在这里，支持随时恢复与重命名。"
      clearButtonLabel="清空历史"
      clearConfirmTitle="清空 Excel 解析历史？"
      clearConfirmDescription="将删除所有已保存的 Excel 解析记录，此操作无法撤销。"
      getRenamePlaceholder={(item) => item.fileName}
      onRestore={handleRestore}
      onRename={(item, nextName) => rename(item.id, nextName)}
      onRemove={remove}
      onClear={handleClear}
      renderEditSubtitle={(item) => (
        <Text fz="xs" c="dimmed" truncate className="tabular">
          {formatHistoryTime(item.createdAt)} · {item.sheetCount} 个工作表 ·{' '}
          {item.size}
        </Text>
      )}
      renderItemContent={(item) => {
        const displayTitle = item.name ?? item.fileName
        return (
          <>
            <Stack gap={4} style={{ flex: '1 1 0', minWidth: 0 }}>
              <Group gap="xs" className="tabular">
                <Text fz="xs" c="dimmed">
                  {formatHistoryTime(item.createdAt)}
                </Text>
                <Text fz="xs" c="dimmed">
                  {item.sheetCount} 个工作表
                </Text>
              </Group>
              <Text fz="xs" fw={item.name ? 600 : 500} truncate>
                {displayTitle}
              </Text>
              {item.name ? (
                <Text fz="xs" c="dimmed" truncate>
                  {item.fileName}
                </Text>
              ) : null}
            </Stack>

            <Stack
              gap={2}
              align="flex-end"
              className="tabular"
              style={{ flexShrink: 0 }}
            >
              <Text fz="xs" c="dimmed" ta="right">
                {item.size}
              </Text>
              {item.activeSheetName ? (
                <Text fz="xs" c="dimmed" ta="right" maw={110} truncate>
                  {item.activeSheetName}
                </Text>
              ) : null}
            </Stack>
          </>
        )
      }}
    />
  )
}

export default ExcelHistoryPanel
