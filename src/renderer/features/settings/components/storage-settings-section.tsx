import { useCallback, useEffect, useState } from 'react'
import { Button, Group, Text } from '@mantine/core'

import type { StorageCleanupMode, StorageUsage } from '@shared/ipc'
import { ConfirmModal } from '@/components/confirm-modal'
import { useToast } from '@/hooks/useToast'
import { formatFileSize } from '@/utils/common'
import { SettingsGroup } from './settings-group'
import { SettingsRow } from './settings-row'

/**
 * 设置页「存储空间」分区。
 *
 * 展示缓存与应用全部数据的磁盘占用，提供「清理缓存」与「清空数据」两项操作，
 * 均通过二次确认弹窗提示预计释放空间并在重启后的启动最早期完成无锁清理。
 */
export const StorageSettingsSection = () => {
  const [usage, setUsage] = useState<StorageUsage | null>(null)
  const [pendingMode, setPendingMode] = useState<StorageCleanupMode | null>(
    null,
  )
  const [submitting, setSubmitting] = useState(false)
  const { showToast } = useToast()

  const refreshUsage = useCallback(async () => {
    try {
      const next = await window.electronAPI.getStorageUsage()
      setUsage(next)
    } catch {
      // 体积统计失败不阻断设置页展示
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void window.electronAPI
      .getStorageUsage()
      .then((next) => {
        if (!cancelled) setUsage(next)
      })
      .catch(() => {
        // 体积统计失败不阻断设置页展示
      })
    return () => {
      cancelled = true
    }
  }, [])

  const openConfirm = async (mode: StorageCleanupMode) => {
    setPendingMode(mode)
    await refreshUsage()
  }

  const handleConfirm = async () => {
    if (!pendingMode || submitting) return

    setSubmitting(true)
    try {
      const result =
        await window.electronAPI.cleanupStorageAndRelaunch(pendingMode)
      if (!result.ok) {
        setPendingMode(null)
        showToast(
          '暂无法执行清理',
          result.blockedReason || '当前有任务正在进行，请稍后再试',
          'error',
        )
      }
    } catch (error) {
      setPendingMode(null)
      showToast(
        '清理失败',
        error instanceof Error ? error.message : String(error),
        'error',
      )
    } finally {
      setSubmitting(false)
    }
  }

  const releaseBytes =
    pendingMode === 'all'
      ? (usage?.allDataBytes ?? 0)
      : (usage?.cacheBytes ?? 0)

  return (
    <>
      <SettingsGroup id="storage" title="存储空间">
        <SettingsRow
          label="缓存"
          help="使用过程中产生的临时数据，清理不影响正常使用。"
        >
          <Group gap="sm" wrap="nowrap">
            <Text fz="xs" c="dimmed" className="tabular">
              {usage ? formatFileSize(usage.cacheBytes) : '计算中…'}
            </Text>
            <Button
              type="button"
              variant="light"
              color="gray"
              size="xs"
              onClick={() => void openConfirm('cache')}
            >
              清理
            </Button>
          </Group>
        </SettingsRow>

        <SettingsRow
          label="应用数据"
          help="使用过程中产生的全部数据，包括用户设置、各品类入口目录、历史记录与日志，清空后将恢复到初始状态。"
        >
          <Group gap="sm" wrap="nowrap">
            <Text fz="xs" c="dimmed" className="tabular">
              {usage ? formatFileSize(usage.allDataBytes) : '计算中…'}
            </Text>
            <Button
              type="button"
              variant="light"
              color="red"
              size="xs"
              onClick={() => void openConfirm('all')}
            >
              清空
            </Button>
          </Group>
        </SettingsRow>
      </SettingsGroup>

      <ConfirmModal
        opened={pendingMode !== null}
        onClose={() => {
          if (!submitting) setPendingMode(null)
        }}
        onConfirm={() => void handleConfirm()}
        title={pendingMode === 'all' ? '确认清空全部数据？' : '确认清理缓存？'}
        description={
          pendingMode === 'all'
            ? `将清除全部设置、各品类入口目录、扫描与解析历史及日志并恢复初始状态，预计释放 ${formatFileSize(releaseBytes)}，完成后将重启应用。`
            : `清理后可释放 ${formatFileSize(releaseBytes)} 存储空间，完成后将重启应用。`
        }
        cancelLabel="取消"
        confirmLabel={pendingMode === 'all' ? '清空并重启' : '清理并重启'}
        confirmColor={pendingMode === 'all' ? 'red' : 'blue'}
        loading={submitting}
      />
    </>
  )
}
