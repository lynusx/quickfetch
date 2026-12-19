import { useDeferredValue, useMemo, useState } from 'react'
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
  Box,
  Button,
  Center,
  EmptyState,
  Group,
  NumberInput,
  SegmentedControl,
  Stack,
  Text,
} from '@mantine/core'
import { Dropzone, MIME_TYPES } from '@mantine/dropzone'
import {
  useDebouncedCallback,
  useDisclosure,
  useTimeout,
} from '@mantine/hooks'
import { useShallow } from 'zustand/react/shallow'

import { PageSectionDivider } from '@/components/page-shell/page-shell'
import { Panel, PanelBody } from '@/components/panel'
import { treeSelectClasses } from '@/components/tree-select'
import { useSettingsStore } from '@/features/settings/settingsStore'
import { useToast } from '@/hooks/useToast'
import {
  DEFAULT_EXCEL_HORIZONTAL_GROUP_SIZE,
  DEFAULT_EXCEL_VERTICAL_GROUP_SIZE,
  DEFAULT_PREFERENCES,
  EXCEL_LAYOUT_GROUP_SIZE_RANGE,
} from '@shared/ipc'
import { showExportSuccessNotification } from './export-success-notification'
import SheetFilterPanel, { FlatTreeSelectControl } from './sheet-filter-panel'
import SheetTablePreview from './sheet-table-preview'
import classes from '../excel.module.css'
import { useExcelOperations } from '../hooks/useExcelOperations'
import { useExcelUpload } from '../hooks/useExcelUpload'
import { deriveExcelPreview } from '../pipeline'
import { useExcelSessionStore } from '../stores/excelSessionStore'
import type { ExcelSheet } from '../types'

const EXCEL_MIME_TYPES = [MIME_TYPES.xlsx]
const COPIED_FEEDBACK_MS = 1500

const ExcelViewer = () => {
  const { showToast } = useToast()
  const { copyToClipboard, exportToExcel } = useExcelOperations()
  const { isProcess, uploadFile } = useExcelUpload()
  const [isCopy, setIsCopy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [isExport, setIsExport] = useState(false)
  const { start: scheduleResetCopied, clear: clearResetCopied } = useTimeout(
    () => setCopied(false),
    COPIED_FEEDBACK_MS,
  )

  const layoutDirection = useSettingsStore(
    (state) =>
      state.settings?.preferences.excelLayoutDirection ??
      DEFAULT_PREFERENCES.excelLayoutDirection,
  )
  const layoutGroupSize = useSettingsStore(
    (state) =>
      state.settings?.preferences.excelLayoutGroupSize ??
      DEFAULT_PREFERENCES.excelLayoutGroupSize,
  )
  const savePreferences = useSettingsStore((state) => state.savePreferences)

  const [draftGroupSize, setDraftGroupSize] = useState(layoutGroupSize)
  const [syncedGroupSize, setSyncedGroupSize] = useState(layoutGroupSize)

  if (layoutGroupSize !== syncedGroupSize) {
    setSyncedGroupSize(layoutGroupSize)
    setDraftGroupSize(layoutGroupSize)
  }

  const commitGroupSize = useDebouncedCallback((next: number) => {
    void savePreferences({ excelLayoutGroupSize: next })
  }, 300)

  const {
    fileId,
    sheetCount,
    sheetName,
    parsedSheet,
    hasProcessStructure,
    lines,
    defects,
    processes,
    selectedLines,
    selectedDefects,
    selectedProcesses,
    setSelectedProcesses,
    selectAllFilters,
  } = useExcelSessionStore(
    useShallow((state) => ({
      fileId: state.file?.id ?? null,
      sheetCount: state.file?.sheets.length ?? 0,
      sheetName: state.file?.sheets[state.sheetIndex]?.name ?? '结果预览',
      parsedSheet: state.parsedSheet,
      hasProcessStructure: state.hasProcessStructure,
      lines: state.lines,
      defects: state.defects,
      processes: state.processes,
      selectedLines: state.selectedLines,
      selectedDefects: state.selectedDefects,
      selectedProcesses: state.selectedProcesses,
      setSelectedProcesses: state.setSelectedProcesses,
      selectAllFilters: state.selectAllFilters,
    })),
  )

  const shouldAutoExpand = sheetCount > 1 && !hasProcessStructure
  const [prevFileId, setPrevFileId] = useState<string | null>(fileId)
  const [filterExpanded, { open: openFilter, close: closeFilter }] =
    useDisclosure(shouldAutoExpand)

  if (fileId !== prevFileId) {
    setPrevFileId(fileId)
    if (shouldAutoExpand) openFilter()
    else closeFilter()
  }

  const deferredLines = useDeferredValue(selectedLines)
  const deferredDefects = useDeferredValue(selectedDefects)
  const deferredProcesses = useDeferredValue(selectedProcesses)
  const deferredDirection = useDeferredValue(layoutDirection)
  const deferredGroupSize = useDeferredValue(draftGroupSize)

  // 基于缓存的 ParsedSheet 同步派生结果表，零 useEffect 回写、零重复 parseSheet
  const sheet = useMemo(
    () =>
      deriveExcelPreview({
        parsed: parsedSheet,
        sheetName,
        selectedLines: deferredLines,
        selectedDefects: deferredDefects,
        selectedProcesses: deferredProcesses,
        layout: {
          direction: deferredDirection,
          groupSize: deferredGroupSize,
        },
      }),
    [
      parsedSheet,
      sheetName,
      deferredLines,
      deferredDefects,
      deferredProcesses,
      deferredDirection,
      deferredGroupSize,
    ],
  )

  if (!fileId) return null

  const handleCopyToClipboard = async (target: ExcelSheet) => {
    try {
      setIsCopy(true)
      await copyToClipboard(target)
      setCopied(true)
      clearResetCopied()
      scheduleResetCopied()
    } catch (error) {
      showToast(
        '复制失败',
        error instanceof Error ? error.message : '请重试',
        'error',
      )
    } finally {
      setIsCopy(false)
    }
  }

  const handleExportToExcel = async (target: ExcelSheet) => {
    try {
      setIsExport(true)
      const savedPath = await exportToExcel(target)
      if (savedPath) {
        showExportSuccessNotification(target.name, savedPath)
      }
    } catch (error) {
      showToast(
        '导出失败',
        error instanceof Error ? error.message : '请重试',
        'error',
      )
    } finally {
      setIsExport(false)
    }
  }

  const handleDirectionChange = (value: string) => {
    if (value !== 'vertical' && value !== 'horizontal') return
    if (value === layoutDirection) return

    const prevDefault =
      layoutDirection === 'horizontal'
        ? DEFAULT_EXCEL_HORIZONTAL_GROUP_SIZE
        : DEFAULT_EXCEL_VERTICAL_GROUP_SIZE
    const nextDefault =
      value === 'horizontal'
        ? DEFAULT_EXCEL_HORIZONTAL_GROUP_SIZE
        : DEFAULT_EXCEL_VERTICAL_GROUP_SIZE
    const nextGroupSize =
      draftGroupSize === prevDefault ? nextDefault : draftGroupSize

    commitGroupSize.cancel()
    setDraftGroupSize(nextGroupSize)
    void savePreferences({
      excelLayoutDirection: value,
      excelLayoutGroupSize: nextGroupSize,
    })
  }

  const hasResultData = sheet.data.length > 0
  const missingLines = lines.size > 0 && selectedLines.length === 0
  const missingDefects = defects.size > 0 && selectedDefects.length === 0
  const missingProcesses =
    processes.length > 0 && selectedProcesses.length === 0
  const missingFilterDimension =
    missingLines || missingDefects || missingProcesses
  const missingDimensions: string[] = []
  if (missingLines) missingDimensions.push('线别')
  if (missingDefects) missingDimensions.push('不良项')
  if (missingProcesses) missingDimensions.push('工序')
  const missingLabel = missingDimensions.join('、')

  const canSelectAllFilters =
    hasProcessStructure &&
    (lines.size > 0 || defects.size > 0 || processes.length > 0)

  const showFilterPanel =
    sheetCount > 0 &&
    (sheetCount > 1 || lines.size > 0 || defects.size > 0)

  return (
    <>
      <Stack gap="md" miw={0} style={{ flex: 1, minHeight: 0 }}>
        {showFilterPanel ? (
          <>
            <SheetFilterPanel
              expanded={filterExpanded}
              onExpandedChange={(next) => (next ? openFilter() : closeFilter())}
            />
            <PageSectionDivider />
          </>
        ) : null}

        <Panel
          variant="flat"
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <Box className={treeSelectClasses.filterGridWrap}>
            <Box
              className={`${treeSelectClasses.filterGrid} ${classes.resultToolbarGrid}`}
            >
              {hasProcessStructure && processes.length > 0 ? (
                <Box className={treeSelectClasses.filterCell}>
                  <Group gap="xs" align="center" wrap="nowrap" w="100%" miw={0}>
                    <Text fz="sm" fw={500} style={{ flexShrink: 0 }}>
                      工序
                    </Text>
                    <FlatTreeSelectControl
                      size="xs"
                      allNodeValue="__all_processes__"
                      allNodeLabel="全部工序"
                      options={processes}
                      value={selectedProcesses}
                      onChange={setSelectedProcesses}
                      placeholder="选择工序"
                      nothingFoundMessage="没有匹配的工序"
                      ariaLabel="选择工序"
                    />
                  </Group>
                </Box>
              ) : null}

              {hasProcessStructure ? (
                <Box className={treeSelectClasses.filterCell}>
                  <Group gap="xs" align="center" wrap="nowrap" w="100%" miw={0}>
                    <Text fz="sm" fw={500} style={{ flexShrink: 0 }}>
                      排列方式
                    </Text>
                    <SegmentedControl
                      size="xs"
                      style={{ flexShrink: 0 }}
                      value={layoutDirection}
                      onChange={handleDirectionChange}
                      data={[
                        { label: '垂直', value: 'vertical' },
                        { label: '水平', value: 'horizontal' },
                      ]}
                      aria-label="选择排列方向"
                    />
                    <NumberInput
                      size="xs"
                      miw={68}
                      style={{ flex: '1 1 0', minWidth: 68 }}
                      min={EXCEL_LAYOUT_GROUP_SIZE_RANGE.min}
                      max={EXCEL_LAYOUT_GROUP_SIZE_RANGE.max}
                      step={EXCEL_LAYOUT_GROUP_SIZE_RANGE.step}
                      allowDecimal={false}
                      allowNegative={false}
                      clampBehavior="strict"
                      value={draftGroupSize}
                      onChange={(value) => {
                        if (typeof value === 'number') {
                          setDraftGroupSize(value)
                          commitGroupSize(value)
                        }
                      }}
                      onBlur={() => {
                        commitGroupSize.flush()
                      }}
                      suffix={layoutDirection === 'vertical' ? ' 行' : ' 列'}
                      aria-label={
                        layoutDirection === 'vertical'
                          ? '设置垂直排列行数'
                          : '设置水平排列列数'
                      }
                    />
                  </Group>
                </Box>
              ) : null}

              <Box className={classes.resultToolbarActions}>
                <Group gap="xs" wrap="nowrap">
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
                      hasResultData && void handleCopyToClipboard(sheet)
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
                      hasResultData && void handleExportToExcel(sheet)
                    }
                  >
                    {isExport ? '导出中…' : '导出 Excel'}
                  </Button>
                </Group>
              </Box>
            </Box>
          </Box>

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
            {hasResultData ? (
              <SheetTablePreview sheet={sheet} />
            ) : (
              <Center style={{ flex: 1, minHeight: 0 }} p="xl">
                <EmptyState
                  size="sm"
                  withIndicatorBackground
                  icon={<Table2 strokeWidth={1.5} />}
                  title={
                    !hasProcessStructure
                      ? '当前工作表无可统计的工序数据'
                      : missingFilterDimension
                        ? `请先选择${missingLabel}`
                        : '当前筛选条件下暂无匹配数据'
                  }
                  description={
                    !hasProcessStructure
                      ? sheetCount > 1
                        ? '未识别到工序进站时间列结构，请在上方切换其他工作表。'
                        : '未识别到工序进站时间列结构，可点击顶部工作簿切换文件，或直接拖入新的 .xlsx 文件。'
                      : missingFilterDimension
                        ? undefined
                        : '请调整上方的筛选条件后再试。'
                  }
                >
                  {canSelectAllFilters ? (
                    <EmptyState.Actions>
                      <Button
                        type="button"
                        size="xs"
                        variant="light"
                        leftSection={<RotateCcw size={14} strokeWidth={1.75} />}
                        onClick={selectAllFilters}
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
              title="释放 .xlsx 以替换当前工作簿"
            />
          </Dropzone.Accept>
          <Dropzone.Reject>
            <EmptyState
              size="md"
              variant="light"
              color="red"
              icon={<X strokeWidth={1.5} />}
              title="不支持该文件"
              description="请选择 .xlsx 文件（不支持旧版 .xls）"
            />
          </Dropzone.Reject>
          <Dropzone.Idle>
            <EmptyState
              size="md"
              variant="light"
              icon={<FileSpreadsheet strokeWidth={1.5} />}
              title="释放 .xlsx 以替换当前工作簿"
            />
          </Dropzone.Idle>
        </Center>
      </Dropzone.FullScreen>
    </>
  )
}

export default ExcelViewer
