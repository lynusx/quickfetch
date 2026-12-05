import { FolderOpen } from 'lucide-react'
import { Button, Group, Stack, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'

import { DEFAULT_TOAST_DURATION_MS } from '@/hooks/useToast'

const EXPORT_SUCCESS_NOTIFICATION_ID = 'excel-export-success'

/**
 * 导出成功通知：与全局通知一致在 4000ms 后自动关闭，点击「打开目录」立即关闭并定位文件。
 * 将标题与说明组合在左侧 Stack，使「打开目录」按钮与 Notification 右侧关闭按钮垂直居中对齐。
 */
export const showExportSuccessNotification = (
  sheetName: string,
  savedPath: string,
) => {
  const handleOpenFolder = () => {
    notifications.hide(EXPORT_SUCCESS_NOTIFICATION_ID)
    void window.electronAPI.showItemInFolder(savedPath)
  }

  // 先隐藏旧通知再展示，确保连续导出时能刷新内容与路径
  notifications.hide(EXPORT_SUCCESS_NOTIFICATION_ID)
  notifications.show({
    id: EXPORT_SUCCESS_NOTIFICATION_ID,
    color: 'green',
    autoClose: DEFAULT_TOAST_DURATION_MS,
    message: (
      <Group justify="space-between" align="center" gap="sm" wrap="nowrap">
        <Stack gap={2} style={{ minWidth: 0 }}>
          <Text fz="sm" fw={500} lh={1.4}>
            导出成功
          </Text>
          <Text fz="sm" c="dimmed" lh={1.4} truncate>
            已导出「{sheetName}」解析结果
          </Text>
        </Stack>
        <Button
          type="button"
          size="compact-xs"
          variant="light"
          leftSection={<FolderOpen size={13} strokeWidth={1.75} />}
          style={{ flexShrink: 0 }}
          onClick={handleOpenFolder}
        >
          打开目录
        </Button>
      </Group>
    ),
  })
}
