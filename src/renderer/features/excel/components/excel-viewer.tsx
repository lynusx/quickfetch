import { useEffect, useRef, useState } from 'react'
import {
  Check,
  ClipboardCopy,
  Download,
  FileSpreadsheet,
  RotateCcw,
  Table2,
  Upload,
  X,
} from 'lucide-react'
import {
  Button,
  Center,
  EmptyState,
  FileButton,
  Group,
  Stack,
  Text,
} from '@mantine/core'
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
const EXCEL_ACCEPT =
  '.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel'

const ExcelViewer = () => {
  const { file, sheet, hasProcessStructure } = useExcelStore()
  const {
    lines,
    defects,
    selectedLines,
    selectedDefects,
    setSelectedLines,
    setSelectedDefects,
  } = useSheetFilterStore()
  const { isProcess, uploadFile } = useExcelUpload()
  const fileResetRef = useRef<() => void>(null)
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

  const handleReplaceFile = (nextFile: File | null) => {
    if (nextFile) {
      void uploadFile(nextFile)
    }
    fileResetRef.current?.()
  }

  const handleSelectAllFilters = () => {
    if (lines.size > 0) setSelectedLines(Array.from(lines))
    if (defects.size > 0) setSelectedDefects(Array.from(defects))
  }

  const canSelectAllFilters =
    hasProcessStructure && (lines.size > 0 || defects.size > 0)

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
            key={hasResultData ? 'table' : 'empty'}
            className="app-fade-enter"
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
              <Center style={{ flex: 1, minHeight: 0 }} p="xl">
                <EmptyState
                  size="sm"
                  withIndicatorBackground
                  icon={<Table2 strokeWidth={1.5} />}
                  title={
                    !hasProcessStructure
                      ? '当前工作表无可统计的制程数据'
                      : missingFilterDimension
                        ? `请先选择${missingLabel}`
                        : '当前筛选条件下暂无匹配数据'
                  }
                  description={
                    !hasProcessStructure
                      ? file.sheets.length > 1
                        ? '未识别到 WaferID、线别、不良项与工序设备列结构，请在上方切换其他工作表。'
                        : '未识别到 WaferID、线别、不良项与工序设备列结构，请更换其他 Excel 文件。'
                      : missingFilterDimension
                        ? `请至少勾选一个${missingLabel}以查看统计结果。`
                        : '请调整上方的筛选条件后再试。'
                  }
                >
                  {!hasProcessStructure && file.sheets.length <= 1 ? (
                    <EmptyState.Actions>
                      <FileButton
                        resetRef={fileResetRef}
                        onChange={handleReplaceFile}
                        accept={EXCEL_ACCEPT}
                        disabled={isProcess}
                      >
                        {(fileProps) => (
                          <Button
                            type="button"
                            size="xs"
                            variant="light"
                            loading={isProcess}
                            onClick={fileProps.onClick}
                            leftSection={
                              <FileSpreadsheet size={14} strokeWidth={1.75} />
                            }
                          >
                            更换 Excel 文件
                          </Button>
                        )}
                      </FileButton>
                    </EmptyState.Actions>
                  ) : canSelectAllFilters ? (
                    <EmptyState.Actions>
                      <Button
                        type="button"
                        size="xs"
                        variant="light"
                        leftSection={<RotateCcw size={14} strokeWidth={1.75} />}
                        onClick={handleSelectAllFilters}
                      >
                        全选筛选条件
                      </Button>
                    </EmptyState.Actions>
                  ) : null}
                </EmptyState>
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
        <Center mih={240} style={{ pointerEvents: 'none' }}>
          <Dropzone.Accept>
            <EmptyState
              size="md"
              variant="light"
              icon={<Upload strokeWidth={1.5} />}
              title="释放以替换当前工作簿"
              description={`支持 .xlsx、.xls，最大 ${MAX_EXCEL_SIZE_LABEL}`}
            />
          </Dropzone.Accept>
          <Dropzone.Reject>
            <EmptyState
              size="md"
              variant="light"
              color="red"
              icon={<X strokeWidth={1.5} />}
              title="不支持该文件"
              description={`请选择 .xlsx 或 .xls 文件，且不超过 ${MAX_EXCEL_SIZE_LABEL}`}
            />
          </Dropzone.Reject>
          <Dropzone.Idle>
            <EmptyState
              size="md"
              variant="light"
              icon={<FileSpreadsheet strokeWidth={1.5} />}
              title="释放以替换当前工作簿"
              description={`支持 .xlsx、.xls，最大 ${MAX_EXCEL_SIZE_LABEL}`}
            />
          </Dropzone.Idle>
        </Center>
      </Dropzone.FullScreen>
    </>
  )
}

export default ExcelViewer
