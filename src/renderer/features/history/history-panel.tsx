import { useEffect, useMemo, useRef } from 'react'
import { Group, Stack, Text } from '@mantine/core'
import { useShallow } from 'zustand/react/shallow'

import {
  HistoryDrawer,
  formatHistoryTime,
} from '@/components/history-drawer'
import { formatDuration } from '@/utils/common'
import { toErrorMessage } from '@/utils/error'
import {
  AOI_IMAGE_KIND_LABEL,
  DEFAULT_AOI_IMAGE_KIND,
  elPlantOf,
  plantLabel,
} from '@shared/ipc'
import type { ScanCategory, ScanHistoryItem, ScanTaskStatus } from '@shared/ipc'
import { SCAN_CATEGORY_LABEL } from '@shared/scanCategories'
import { ScanStatusBadge } from '../scan/components/scan-status-badge'
import { useHistoryStore } from './historyStore'

const plantTextOf = (item: ScanHistoryItem): string => {
  const first = item.params.machines[0]
  if (!first) return ''
  const raw =
    item.category === 'el'
      ? (elPlantOf(first) ?? '')
      : (first.split('/')[0] ?? '')
  return raw ? plantLabel(raw) : ''
}

const summarize = (item: ScanHistoryItem): string => {
  const { machines, date, shift, slots, types, levels, aoiImageKind } =
    item.params
  const day =
    date.length === 8
      ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`
      : date
  const plantText = plantTextOf(item)
  const parts = [
    plantText ? `${plantText} ${machines.length} 台` : `${machines.length} 台`,
    `${day} ${shift}`,
  ]

  if (item.category === 'pl' && levels?.length) {
    parts.push(`缺陷等级 ${levels.join('/')}`)
  }

  if (item.category === 'aoi') {
    parts.push(AOI_IMAGE_KIND_LABEL[aoiImageKind ?? DEFAULT_AOI_IMAGE_KIND])
  }

  if (slots.length > 0) {
    parts.push(`${slots.length} 时段`)
  }

  if (types.length > 0) {
    parts.push(
      types.length <= 2
        ? types.join('、')
        : `${types.slice(0, 2).join('、')} 等 ${types.length} 类`,
    )
  }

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
 * 扫描历史面板 adapter：绑定 `useHistoryStore` 与按品类过滤后的扫描摘要渲染。
 */
const HistoryPanel = ({
  category,
  onRestore,
  showToast,
  activeId,
  activeStatus,
  disabledReason,
}: HistoryPanelProps) => {
  const {
    items,
    loaded,
    loading,
    error,
    loadingTaskId,
    load,
    rename,
    remove,
    clear,
    setLoadingTask,
  } = useHistoryStore(
    useShallow((state) => ({
      items: state.items,
      loaded: state.loaded,
      loading: state.loading,
      error: state.error,
      loadingTaskId: state.loadingTaskId,
      load: state.load,
      rename: state.rename,
      remove: state.remove,
      clear: state.clear,
      setLoadingTask: state.setLoadingTask,
    })),
  )

  const visible = useMemo(
    () =>
      items.filter(
        (item) =>
          (item.totalImages > 0 ||
            item.status === 'interrupted' ||
            item.diagnosed) &&
          item.category === category,
      ),
    [items, category],
  )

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

  const handleRestore = async (item: ScanHistoryItem): Promise<boolean> => {
    if (loadingTaskId || disabledReason) return false

    setLoadingTask(item.id)
    try {
      await onRestore(item)
      return true
    } finally {
      setLoadingTask(null)
    }
  }

  const handleClear = (): void => {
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
    <HistoryDrawer
      title="扫描历史"
      items={visible}
      loading={loading}
      error={error}
      activeId={activeId}
      restoringId={loadingTaskId}
      disabledReason={disabledReason}
      clearButtonLabel="清空当前品类"
      clearConfirmTitle={`清空${SCAN_CATEGORY_LABEL[category]}历史？`}
      clearConfirmDescription={`将删除${SCAN_CATEGORY_LABEL[category]}下所有已保存的扫描记录，此操作无法撤销。`}
      getRenamePlaceholder={summarize}
      onRestore={handleRestore}
      onRename={(item, nextName) => rename(item.id, nextName)}
      onRemove={remove}
      onClear={handleClear}
      renderEditSubtitle={(item) => (
        <Text fz="xs" c="dimmed" truncate>
          {summarize(item)}
        </Text>
      )}
      renderItemContent={(item) => {
        const summaryText = summarize(item)
        return (
          <>
            <Stack gap={4} style={{ flex: '1 1 0', minWidth: 0 }}>
              <Group gap="xs" className="tabular">
                <Text fz="xs" c="dimmed">
                  {formatHistoryTime(item.createdAt)}
                </Text>
                <ScanStatusBadge status={item.status} size="xs" />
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
                {item.totalImages} 张 · {item.hitMachines}/{item.machineCount}{' '}
                台
              </Text>
              <Text fz="xs" c="dimmed" ta="right">
                {formatDuration(item.elapsedMs)}
              </Text>
            </Stack>
          </>
        )
      }}
    />
  )
}

export default HistoryPanel
