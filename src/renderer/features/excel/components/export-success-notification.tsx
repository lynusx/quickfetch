import { FolderOpen } from 'lucide-react'
import { Button, Group, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'

const EXPORT_SUCCESS_NOTIFICATION_ID = 'excel-export-success'

/**
 * 导出成功通知：不自动关闭，复用固定 ID 避免堆积，并在右侧提供定位导出文件的快捷按钮。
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
    autoClose: false,
    title: '导出成功',
    message: (
      <Group justify="space-between" align="center" gap="sm" wrap="nowrap">
        <Text fz="sm" c="dimmed" style={{ minWidth: 0 }}>
          已导出「{sheetName}」解析结果
        </Text>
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
