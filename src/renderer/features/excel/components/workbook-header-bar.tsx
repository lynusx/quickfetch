import { FileSpreadsheet, RefreshCw, X } from 'lucide-react'
import { ActionIcon, Box, Button, Group, Text, Tooltip } from '@mantine/core'

import { useExcelUpload } from '../hooks/useExcelUpload'
import { useExcelStore } from '../stores/excelStore'
import { useSheetFilterStore } from '../stores/sheetFilterStore'

/**
 * Excel 页吸顶标题栏右侧的紧凑工作簿入口（Page Header Actions）。
 */
const WorkbookHeaderBar = () => {
  const { file, setFile } = useExcelStore()
  const resetFilters = useSheetFilterStore((state) => state.reset)
  const { isProcess, pickFile } = useExcelUpload()

  if (!file) return null

  const handleClearFile = () => {
    resetFilters()
    setFile(null)
  }

  const displayName = file.customName ?? file.name
  const fileTooltip = `${file.customName ? `${file.customName}（原文件：${file.name}）` : file.name} · ${file.size} · ${file.sheets.length} 个工作表（点击更换）`

  return (
    <Group gap="xs" wrap="nowrap" miw={0}>
      <Tooltip label={isProcess ? '正在解析工作簿…' : fileTooltip}>
        <Box component="span" style={{ display: 'inline-flex' }}>
          <Button
            type="button"
            variant="light"
            color="gray"
            size="xs"
            loading={isProcess}
            onClick={() => {
              void pickFile()
            }}
            leftSection={<FileSpreadsheet size={14} strokeWidth={1.75} />}
            rightSection={<RefreshCw size={12} strokeWidth={1.75} />}
          >
            <Text fz="xs" maw={220} truncate>
              {isProcess ? '解析中…' : displayName}
            </Text>
          </Button>
        </Box>
      </Tooltip>

      <Tooltip label={isProcess ? '正在解析工作簿…' : '清除当前文件'}>
        <Box component="span" style={{ display: 'inline-flex' }}>
          <ActionIcon
            type="button"
            variant="subtle"
            color="gray"
            size="sm"
            aria-label="清除当前文件"
            disabled={isProcess}
            onClick={handleClearFile}
          >
            <X size={15} strokeWidth={1.75} />
          </ActionIcon>
        </Box>
      </Tooltip>
    </Group>
  )
}

export default WorkbookHeaderBar
