import { useEffect, useState } from 'react'
import {
  Check,
  ClipboardCopy,
  Download,
  FileSpreadsheet,
  Table2,
  Upload,
  X,
} from 'lucide-react'
import { Button, Center, Group, Stack, Text, ThemeIcon } from '@mantine/core'
import { Dropzone, MIME_TYPES } from '@mantine/dropzone'

import { Panel, PanelBody, PanelHeader } from '@/components/panel'
import { MAX_EXCEL_SIZE_BYTES, MAX_EXCEL_SIZE_LABEL } from '../constants'
import SheetFilterPanel from './sheet-filter-panel'
import SheetTablePreview from './sheet-table-preview'
import { useExcelUpload } from '../hooks/useExcelUpload'
import { useExcelViewer } from '../hooks/useExcelViewer'
import { useExcelStore } from '../stores/excelStore'
import { useSheetFilterStore } from '../stores/sheetFilterStore'

const EXCEL_MIME_TYPES = [MIME_TYPES.xlsx, MIME_TYPES.xls]

const ExcelViewer = () => {
  const { file, sheet, hasProcessStructure } = useExcelStore()
  const { lines, defects, selectedLines, selectedDefects } =
    useSheetFilterStore()
  const { isProcess, uploadFile } = useExcelUpload()
  const {
    generateSheetDate,
    handleCopyToClipboard,
    handleExportToExcel,
    isCopy,
    copied,
    isExport,
  } = useExcelViewer()

  const fileId = file?.id ?? null
  const [prevFileId, setPrevFileId] = useState<string | null>(fileId)
  const [filterExpanded, setFilterExpanded] = useState(true)

  if (fileId !== prevFileId) {
    setPrevFileId(fileId)
    setFilterExpanded(true)
  }

  useEffect(() => {
    generateSheetDate()
  }, [generateSheetDate])

  if (!file) return null

  const hasResultData = Boolean(sheet && sheet.data.length > 0)
  const missingLines = lines.size > 0 && selectedLines.length === 0
  const missingDefects = defects.size > 0 && selectedDefects.length === 0
  const missingFilterDimension = missingLines || missingDefects
  const missingLabel =
    missingLines && missingDefects
      ? '线别与不良项'
      : missingLines
        ? '线别'
        : '不良项'

  return (
    <>
      <Stack gap="md" miw={0} style={{ flex: 1, minHeight: 0 }}>
        <SheetFilterPanel
          expanded={filterExpanded}
          onExpandedChange={setFilterExpanded}
        />

        <Panel
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <PanelHeader
            icon={<Table2 size={14} strokeWidth={1.75} />}
            title={
              <Group gap="xs" wrap="nowrap">
                <span>解析结果</span>
                {hasResultData && sheet ? (
                  <Text span fz="sm" fw={400} c="dimmed" className="tabular">
                    {sheet.rowCount} 行 × {sheet.colCount} 列
                  </Text>
                ) : null}
              </Group>
            }
            actions={
              <>
                <Button
                  type="button"
                  size="xs"
                  disabled={!hasResultData || isCopy}
                  leftSection={
                    copied ? (
                      <Check size={14} strokeWidth={1.75} />
                    ) : (
                      <ClipboardCopy size={14} strokeWidth={1.75} />
                    )
                  }
                  onClick={() =>
                    hasResultData && sheet && void handleCopyToClipboard(sheet)
                  }
                >
                  {copied ? '已复制' : '复制'}
                </Button>
                <Button
                  type="button"
                  variant="light"
                  color="gray"
                  size="xs"
                  disabled={!hasResultData}
                  loading={isExport}
                  leftSection={<Download size={14} strokeWidth={1.75} />}
                  onClick={() =>
                    hasResultData && sheet && void handleExportToExcel(sheet)
                  }
                >
                  {isExport ? '导出中…' : '导出 Excel'}
                </Button>
              </>
            }
          />

          <PanelBody
            style={{
              flex: 1,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {hasResultData && sheet ? (
              <SheetTablePreview sheet={sheet} />
            ) : (
              <Center style={{ flex: 1, minHeight: 0 }}>
                <Stack align="center" justify="center" gap="xs" py="xl" px="md">
                  <ThemeIcon
                    variant="light"
                    color="gray"
                    size={40}
                    radius="md"
                    mb={4}
                  >
                    <Table2 size={18} strokeWidth={1.75} />
                  </ThemeIcon>
                  <Text fz="sm" fw={500} ta="center">
                    {!hasProcessStructure
                      ? '当前工作表无可统计的制程数据'
                      : missingFilterDimension
                        ? `请先选择${missingLabel}`
                        : '当前筛选条件下暂无匹配数据'}
                  </Text>
                  <Text fz="xs" c="dimmed" ta="center" maw={380}>
                    {!hasProcessStructure
                      ? file.sheets.length > 1
                        ? '未识别到 WaferID、线别、不良项与工序设备列结构，请在上方切换其他工作表。'
                        : '未识别到 WaferID、线别、不良项与工序设备列结构，请点击右上角更换其他 Excel 文件。'
                      : missingFilterDimension
                        ? `请至少勾选一个${missingLabel}以查看统计结果。`
                        : '请调整上方的筛选条件后再试。'}
                  </Text>
                </Stack>
              </Center>
            )}
          </PanelBody>
        </Panel>
      </Stack>

      <Dropzone.FullScreen
        active={!isProcess}
        accept={EXCEL_MIME_TYPES}
        maxSize={MAX_EXCEL_SIZE_BYTES}
        multiple={false}
        onDrop={(files) => {
          if (files.length > 0) {
            void uploadFile(files[0])
          }
        }}
        onReject={(rejections) => {
          const first = rejections[0]
          if (first?.file) {
            void uploadFile(first.file)
          }
        }}
      >
        <Center mih={220} style={{ pointerEvents: 'none' }}>
          <Stack align="center" gap="xs">
            <Dropzone.Accept>
              <ThemeIcon variant="light" size={48} radius="md">
                <Upload size={24} strokeWidth={1.75} />
              </ThemeIcon>
            </Dropzone.Accept>
            <Dropzone.Reject>
              <ThemeIcon variant="light" color="red" size={48} radius="md">
                <X size={24} strokeWidth={1.75} />
              </ThemeIcon>
            </Dropzone.Reject>
            <Dropzone.Idle>
              <ThemeIcon variant="light" size={48} radius="md">
                <FileSpreadsheet size={24} strokeWidth={1.75} />
              </ThemeIcon>
            </Dropzone.Idle>
            <Text fz="md" fw={600}>
              释放以替换当前工作簿
            </Text>
            <Text fz="xs" c="dimmed">
              支持 .xlsx、.xls，最大 {MAX_EXCEL_SIZE_LABEL}
            </Text>
          </Stack>
        </Center>
      </Dropzone.FullScreen>
    </>
  )
}

export default ExcelViewer
