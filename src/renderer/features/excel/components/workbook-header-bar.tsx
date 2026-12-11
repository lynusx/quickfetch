import { X } from 'lucide-react'
import { Box, Button, Group, Text, Tooltip } from '@mantine/core'

import { useExcelSessionStore } from '../stores/excelSessionStore'

/**
 * Excel 页吸顶标题栏右侧的工作簿信息与清空操作（Page Header Actions）。
 */
const WorkbookHeaderBar = () => {
  const file = useExcelSessionStore((state) => state.file)
  const isProcess = useExcelSessionStore((state) => state.isProcess)
  const clearWorkbook = useExcelSessionStore((state) => state.clearWorkbook)

  if (!file) return null

  const displayName = file.customName ?? file.name
  const fileTooltip = `${file.customName ? `${file.customName}（原文件：${file.name}）` : file.name} · ${file.size} · ${file.sheets.length} 个工作表`

  return (
    <Group gap="xs" wrap="nowrap" justify="flex-end" miw={0}>
      <Tooltip label={isProcess ? '正在解析工作簿…' : fileTooltip}>
        <Text
          component="span"
          fz="xs"
          fw={500}
          c="dimmed"
          truncate
          miw={0}
          style={{ flex: '0 1 auto', cursor: 'default' }}
        >
          {isProcess ? '解析中…' : displayName}
        </Text>
      </Tooltip>

      <Tooltip label={isProcess ? '正在解析工作簿…' : '清除当前文件'}>
        <Box component="span" style={{ display: 'inline-flex', flexShrink: 0 }}>
          <Button
            type="button"
            variant="light"
            color="gray"
            size="xs"
            disabled={isProcess}
            onClick={clearWorkbook}
            leftSection={<X size={14} strokeWidth={1.75} />}
          >
            清空
          </Button>
        </Box>
      </Tooltip>
    </Group>
  )
}

export default WorkbookHeaderBar
