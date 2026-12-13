import { History, Pencil, Trash2, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Center,
  Collapse,
  Drawer,
  EmptyState,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'

import { ConfirmModal } from '@/components/confirm-modal'
import { TopbarActionButton } from '@/components/topbar-action-button/topbar-action-button'
import { HistoryRenameInput } from '@/features/history/history-rename-input'
import historyClasses from '@/features/history/history.module.css'
import { useSettingsStore } from '@/features/settings/settingsStore'
import { useToast } from '@/hooks/useToast'
import { toErrorMessage } from '@/utils/error'
import { DEFAULT_HISTORY_LIMIT } from '@shared/historyLimit'
import type { ExcelHistoryItem } from '@shared/ipc'
import { useShallow } from 'zustand/react/shallow'
import { useExcelHistoryStore } from '../stores/excelHistoryStore'
import { useExcelSessionStore } from '../stores/excelSessionStore'

const formatTime = (timestamp: number): string => {
  const date = new Date(timestamp)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Excel 解析历史入口（标题栏按钮 + Mantine 原生右侧 Drawer 抽屉，布局对齐扫描页）。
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

  const [open, { open: openDrawer, close: closeDrawer }] = useDisclosure(false)
  const [confirmClear, { open: openConfirmClear, close: closeConfirmClear }] =
    useDisclosure(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)

  useEffect(() => {
    if (!loaded) void load()
  }, [loaded, load])

  const handleCloseDrawer = () => {
    setEditingId(null)
    closeDrawer()
  }

  const handleRestore = async (item: ExcelHistoryItem): Promise<void> => {
    if (loadingRecordId || isProcess) return

    const seq = beginOperation()
    setLoadingRecord(item.id)
    setProcessing(true)
    try {
      const record = await window.electronAPI.loadExcelHistory(item.id)
      if (!isCurrentOperation(seq)) return
      if (!record) {
        showToast('恢复失败', '该解析记录文件已丢失或损坏', 'error')
        void load(true)
        return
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
      handleCloseDrawer()
    } catch (cause) {
      if (isCurrentOperation(seq)) {
        showToast('恢复失败', toErrorMessage(cause, '读取解析记录失败'), 'error')
      }
    } finally {
      setLoadingRecord(null)
      if (isCurrentOperation(seq)) setProcessing(false)
    }
  }

  const handleRenameCommit = async (
    item: ExcelHistoryItem,
    rawName: string,
  ): Promise<void> => {
    setEditingId(null)
    const trimmed = rawName.trim()
    if (trimmed === (item.name ?? '')) return

    setRenamingId(item.id)
    try {
      await rename(item.id, trimmed)
    } finally {
      setRenamingId(null)
    }
  }

  const handleRemove = async (id: string): Promise<void> => {
    if (deletingId) return
    if (editingId === id) setEditingId(null)
    setDeletingId(id)
    try {
      await remove(id)
    } finally {
      setDeletingId(null)
    }
  }

  const handleClear = (): void => {
    closeConfirmClear()
    clear()
      .then(() => showToast('已清空历史', '全部 Excel 解析记录已删除', 'info'))
      .catch((cause: unknown) =>
        showToast('清空失败', toErrorMessage(cause, '清空历史失败'), 'error'),
      )
  }

  const disabledReason = isProcess ? '正在解析工作簿，请稍候' : null

  return (
    <>
      <Tooltip
        label={
          items.length > 0 ? `解析历史（${items.length} 条）` : '解析历史'
        }
      >
        <TopbarActionButton
          active={open}
          drawerToggle
          aria-label="解析历史"
          onClick={() => (open ? handleCloseDrawer() : openDrawer())}
        >
          <History size={16} strokeWidth={1.75} />
        </TopbarActionButton>
      </Tooltip>

      <Drawer
        opened={open}
        onClose={handleCloseDrawer}
        position="right"
        size={480}
        title={
          <Group gap="xs">
            <Text fw={600} fz="md">
              解析历史
            </Text>
            <Text fz="xs" fw={500} c="dimmed" className="tabular">
              {items.length} / {limit}
            </Text>
          </Group>
        }
        classNames={{
          content: historyClasses.drawerContent,
          body: historyClasses.drawerBody,
        }}
      >
        <Collapse
          expanded={Boolean(error)}
          keepMounted={false}
          transitionDuration={160}
        >
          {error ? (
            <Alert
              color="red"
              variant="light"
              py="xs"
              mb="sm"
              icon={<TriangleAlert size={14} strokeWidth={1.75} />}
            >
              <Text fz="xs">{error}</Text>
            </Alert>
          ) : null}
        </Collapse>

        <Box
          key={loading ? 'loading' : items.length === 0 ? 'empty' : 'list'}
          className="app-fade-enter"
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {loading ? (
            <Group justify="center" gap="xs" py="xl">
              <Loader size="xs" />
              <Text fz="xs" c="dimmed">
                正在读取历史记录…
              </Text>
            </Group>
          ) : null}

          {!loading && items.length === 0 ? (
            <Center style={{ flex: 1, minHeight: 0 }} py="xl" px="md">
              <EmptyState
                size="sm"
                withIndicatorBackground
                icon={<History strokeWidth={1.5} />}
                title="还没有历史记录"
                description="上传并解析 Excel 文件后，记录会自动保存在这里，支持随时恢复与重命名。"
              />
            </Center>
          ) : null}

          {!loading && items.length > 0 ? (
            <Box className={historyClasses.list}>
              <ScrollArea scrollbarSize={6} style={{ flex: 1, minHeight: 0 }}>
                {items.map((item) => {
                  const restoring = loadingRecordId === item.id
                  const deleting = deletingId === item.id
                  const renaming = renamingId === item.id
                  const editing = editingId === item.id
                  const busy = restoring || deleting || renaming
                  const isActive = item.id === activeId
                  const restoreDisabled = Boolean(disabledReason) || busy
                  const displayTitle = item.name ?? item.fileName

                  const rowTrigger = editing ? (
                    <Stack gap={4} style={{ flex: '1 1 0', minWidth: 0 }}>
                      <HistoryRenameInput
                        initialValue={item.name ?? ''}
                        placeholder={item.fileName}
                        disabled={renaming}
                        onCommit={(next) => void handleRenameCommit(item, next)}
                        onCancel={() => setEditingId(null)}
                      />
                      <Text fz="xs" c="dimmed" truncate className="tabular">
                        {formatTime(item.createdAt)} · {item.sheetCount}{' '}
                        个工作表 · {item.size}
                      </Text>
                    </Stack>
                  ) : (
                    <UnstyledButton
                      type="button"
                      className={historyClasses.trigger}
                      disabled={restoreDisabled}
                      onClick={() => void handleRestore(item)}
                    >
                      <Stack gap={4} style={{ flex: '1 1 0', minWidth: 0 }}>
                        <Group gap="xs" className="tabular">
                          <Text fz="xs" c="dimmed">
                            {formatTime(item.createdAt)}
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
                          <Text
                            fz="xs"
                            c="dimmed"
                            ta="right"
                            maw={110}
                            truncate
                          >
                            {item.activeSheetName}
                          </Text>
                        ) : null}
                      </Stack>
                    </UnstyledButton>
                  )

                  return (
                    <Box
                      key={item.id}
                      className={historyClasses.row}
                      data-active={isActive || undefined}
                    >
                      {disabledReason && !editing ? (
                        <Tooltip label={disabledReason}>
                          <Box
                            style={{ flex: '1 1 0', minWidth: 0 }}
                            tabIndex={0}
                          >
                            {rowTrigger}
                          </Box>
                        </Tooltip>
                      ) : (
                        rowTrigger
                      )}

                      <Group gap={2} wrap="nowrap" style={{ flexShrink: 0 }}>
                        <Tooltip label="重命名">
                          <ActionIcon
                            variant="subtle"
                            color="gray"
                            size="sm"
                            disabled={busy || editing}
                            loading={renaming}
                            onClick={() => setEditingId(item.id)}
                            aria-label="重命名这条记录"
                          >
                            <Pencil size={14} strokeWidth={1.75} />
                          </ActionIcon>
                        </Tooltip>

                        <Tooltip label="删除这条记录">
                          <ActionIcon
                            variant="subtle"
                            color="gray"
                            size="sm"
                            disabled={busy}
                            loading={deleting}
                            onClick={() => void handleRemove(item.id)}
                            aria-label="删除这条记录"
                          >
                            <Trash2 size={14} strokeWidth={1.75} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    </Box>
                  )
                })}
              </ScrollArea>
            </Box>
          ) : null}
        </Box>

        <Box className={historyClasses.footer}>
          {items.length > 0 ? (
            <Button
              type="button"
              variant="light"
              color="red"
              size="xs"
              leftSection={<Trash2 size={14} strokeWidth={1.75} />}
              onClick={openConfirmClear}
            >
              清空历史
            </Button>
          ) : (
            <Box />
          )}

          <Button
            type="button"
            variant="light"
            color="gray"
            size="xs"
            onClick={handleCloseDrawer}
          >
            关闭
          </Button>
        </Box>
      </Drawer>

      <ConfirmModal
        opened={confirmClear}
        onClose={closeConfirmClear}
        onConfirm={handleClear}
        title="清空 Excel 解析历史？"
        description="将删除所有已保存的 Excel 解析记录，此操作无法撤销。"
        confirmLabel="确认清空"
        confirmColor="red"
      />
    </>
  )
}

export default ExcelHistoryPanel
