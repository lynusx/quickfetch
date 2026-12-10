import { X } from 'lucide-react'
import { Box, Button, Group, Text, Tooltip } from '@mantine/core'

import { useExcelStore } from '../stores/excelStore'
import { useSheetFilterStore } from '../stores/sheetFilterStore'

/**
 * Excel 页吸顶标题栏右侧的工作簿信息与清空操作（Page Header Actions）。
 */
const WorkbookHeaderBar = () => {
  const { file, isProcess, setFile } = useExcelStore()
  const resetFilters = useSheetFilterStore((state) => state.reset)

  if (!file) return null

  const handleClearFile = () => {
    resetFilters()
    setFile(null)
  }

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
            onClick={handleClearFile}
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
