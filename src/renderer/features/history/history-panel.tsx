import { History, Pencil, Trash2, TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  ActionIcon,
  Alert,
  Badge,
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
import { useSettingsStore } from '@/features/settings'
import { DEFAULT_HISTORY_LIMIT } from '@shared/historyLimit'
import { AOI_IMAGE_DIRS, DEFAULT_AOI_IMAGE_KIND } from '@shared/ipc'
import type { ScanCategory, ScanHistoryItem, ScanTaskStatus } from '@shared/ipc'
import { SCAN_CATEGORY_LABEL } from '@shared/scanCategories'
import { useHistoryStore } from './historyStore'
import { HistoryRenameInput } from './history-rename-input'
import { ScanStatusBadge } from '../scan/components/scan-status-badge'
import { formatDuration } from '@/utils/common'
import { toErrorMessage } from '@/utils/error'
import classes from './history.module.css'

const formatTime = (timestamp: number): string => {
  const date = new Date(timestamp)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const summarize = (item: ScanHistoryItem): string => {
  const { machines, date, shift, slots, types, levels, aoiImageKind } =
    item.params
  const day =
    date.length === 8
      ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`
      : date
  const parts = [`${machines.length} 台机台`, `${day} ${shift}`]

  if (item.category === 'pl' && levels?.length) {
    parts.push(`等级 ${levels.join('/')}`)
  }

  if (item.category === 'aoi') {
    parts.push(AOI_IMAGE_DIRS[aoiImageKind ?? DEFAULT_AOI_IMAGE_KIND])
  }

  parts.push(
    slots.length
      ? `${slots.length} 时段 × ${types.length} 类型`
      : `${types.length} 类型`,
  )

  return parts.join(' · ')
}

interface HistoryPanelProps {
  /** 只列出这个类别的历史；各类扫描的结果互不混排 */
  category: ScanCategory
  /** 载入某次历史任务，由页面负责把快照塞进 scanStore */
  onRestore: (item: ScanHistoryItem) => Promise<void> | void
  showToast: (
    title: string,
    message: string,
    type: 'success' | 'error' | 'info',
  ) => void
  /** 当前展示的任务 id，用于高亮 */
  activeId: string | null
  /** 当前任务状态，任务结束时触发一次静默刷新 */
  activeStatus: ScanTaskStatus | null
  /** 存在运行中/暂停任务时禁止恢复历史，避免孤立后台任务 */
  disabledReason?: string | null
}

/**
 * 扫描历史入口（标题栏按钮 + Mantine 原生右侧 Drawer 抽屉）。
 */
const HistoryPanel = ({
  category,
  onRestore,
  showToast,
  activeId,
  activeStatus,
  disabledReason,
}: HistoryPanelProps) => {
  const limit = useSettingsStore(
    (state) => state.settings?.historyLimit ?? DEFAULT_HISTORY_LIMIT,
  )

  const {
    items,
    loaded,
    loading,
    refreshing,
    error,
    loadingTaskId,
    load,
    rename,
    remove,
    clear,
    setLoadingTask,
  } = useHistoryStore()

  const visible = items.filter(
    (item) =>
      (item.totalImages > 0 ||
        item.status === 'interrupted' ||
        item.diagnosed) &&
      item.category === category,
  )

  const [open, { open: openDrawer, close: closeDrawer }] = useDisclosure(false)
  const [confirmClear, { open: openConfirmClear, close: closeConfirmClear }] =
    useDisclosure(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const prevStatusRef = useRef<ScanTaskStatus | null>(activeStatus)

  useEffect(() => {
    if (!loaded) void load()
  }, [loaded, load])

  useEffect(() => {
    const prev = prevStatusRef.current
    prevStatusRef.current = activeStatus

    const wasActive =
      prev === 'pending' || prev === 'running' || prev === 'paused'
    const isNowSettled =
      Boolean(activeStatus) &&
      activeStatus !== 'pending' &&
      activeStatus !== 'running' &&
      activeStatus !== 'paused'

    if (!wasActive || !isNowSettled) return

    const timer = setTimeout(() => {
      void load(true)
    }, 400)

    return () => clearTimeout(timer)
  }, [activeStatus, activeId, load])

  const handleRestore = async (item: ScanHistoryItem): Promise<void> => {
    if (loadingTaskId || disabledReason) return

    setLoadingTask(item.id)

    try {
      await onRestore(item)
      closeDrawer()
    } finally {
      setLoadingTask(null)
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

  const handleRenameCommit = async (
    item: ScanHistoryItem,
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

  const handleCloseDrawer = () => {
    setEditingId(null)
    closeDrawer()
  }

  const handleClear = (): void => {
    closeConfirmClear()
    clear(category)
      .then(() =>
        showToast(
          '已清空历史',
          `${SCAN_CATEGORY_LABEL[category]}的扫描记录已删除`,
          'info',
        ),
      )
      .catch((cause: unknown) =>
        showToast('清空失败', toErrorMessage(cause, '清空历史失败'), 'error'),
      )
  }

  return (
    <>
      <Button
        type="button"
        variant="light"
        color="gray"
        size="xs"
        loading={refreshing}
        onClick={openDrawer}
        leftSection={<History size={14} strokeWidth={1.75} />}
        rightSection={
          visible.length > 0 ? (
            <Text fz="xs" c="dimmed" className="tabular">
              {visible.length}
            </Text>
          ) : null
        }
      >
        历史
      </Button>

      <Drawer
        opened={open}
        onClose={handleCloseDrawer}
        position="right"
        size={480}
        title={
          <Group gap="xs">
            <Text fw={600} fz="md">
              扫描历史
            </Text>
            <Text fz="xs" fw={500} c="dimmed" className="tabular">
              {visible.length} / {limit}
            </Text>
          </Group>
        }
        classNames={{
          content: classes.drawerContent,
          body: classes.drawerBody,
        }}
      >
        <Text fz="xs" c="dimmed" mb="sm">
          点击记录可回填参数并恢复完整图片清单；保留条数在设置页调整。
        </Text>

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
          key={loading ? 'loading' : visible.length === 0 ? 'empty' : 'list'}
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

          {!loading && visible.length === 0 ? (
            <Center style={{ flex: 1, minHeight: 0 }} py="xl" px="md">
              <EmptyState
                size="sm"
                withIndicatorBackground
                icon={<History strokeWidth={1.5} />}
                title="还没有历史记录"
                description="完成一次扫描后，结果会自动出现在这里，退出前中断的任务也会被保存。"
              />
            </Center>
          ) : null}

          {!loading && visible.length > 0 ? (
            <Box className={classes.list}>
              <ScrollArea
                type="auto"
                scrollbarSize={6}
                style={{ flex: 1, minHeight: 0 }}
              >
                {visible.map((item) => {
                  const restoring = loadingTaskId === item.id
                  const deleting = deletingId === item.id
                  const renaming = renamingId === item.id
                  const editing = editingId === item.id
                  const busy = restoring || deleting || renaming
                  const isActive = item.id === activeId
                  const restoreDisabled = Boolean(disabledReason) || busy
                  const summaryText = summarize(item)

                  const rowTrigger = editing ? (
                    <Stack gap={4} style={{ flex: '1 1 0', minWidth: 0 }}>
                      <HistoryRenameInput
                        initialValue={item.name ?? ''}
                        placeholder={summaryText}
                        disabled={renaming}
                        onCommit={(next) => void handleRenameCommit(item, next)}
                        onCancel={() => setEditingId(null)}
                      />
                      <Text fz="xs" c="dimmed" truncate>
                        {summaryText}
                      </Text>
                    </Stack>
                  ) : (
                    <UnstyledButton
                      type="button"
                      className={classes.trigger}
                      disabled={restoreDisabled}
                      onClick={() => void handleRestore(item)}
                    >
                      <Stack gap={4} style={{ flex: '1 1 0', minWidth: 0 }}>
                        <Group gap="xs" className="tabular">
                          <Text fz="xs" c="dimmed">
                            {formatTime(item.createdAt)}
                          </Text>
                          <ScanStatusBadge status={item.status} size="xs" />
                          {item.status === 'completed' &&
                          item.totalImages === 0 ? (
                            <Badge color="yellow" variant="light" size="xs">
                              未命中
                            </Badge>
                          ) : null}
                        </Group>
                        {item.name ? (
                          <>
                            <Text fz="xs" fw={600} truncate>
                              {item.name}
                            </Text>
                            <Text fz="xs" c="dimmed" truncate>
                              {summaryText}
                            </Text>
                          </>
                        ) : (
                          <Text fz="xs" fw={500} truncate>
                            {summaryText}
                          </Text>
                        )}
                      </Stack>

                      <Stack
                        gap={2}
                        align="flex-end"
                        className="tabular"
                        style={{ flexShrink: 0 }}
                      >
                        <Text fz="xs" c="dimmed" ta="right">
                          {item.totalImages} 张 · {item.hitMachines}/
                          {item.machineCount} 台
                        </Text>
                        <Text fz="xs" c="dimmed" ta="right">
                          {formatDuration(item.elapsedMs)}
                        </Text>
                      </Stack>
                    </UnstyledButton>
                  )

                  return (
                    <Box
                      key={item.id}
                      className={classes.row}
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

        <Box className={classes.footer}>
          {visible.length > 0 ? (
            <Button
              type="button"
              variant="light"
              color="red"
              size="xs"
              leftSection={<Trash2 size={14} strokeWidth={1.75} />}
              onClick={openConfirmClear}
            >
              清空当前类别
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
        title={`清空${SCAN_CATEGORY_LABEL[category]}历史？`}
        description="将删除当前类别下所有已保存的扫描记录（不影响其他扫描类别），此操作无法撤销。"
        confirmLabel="确认清空"
        confirmColor="red"
      />
    </>
  )
}

export default HistoryPanel
