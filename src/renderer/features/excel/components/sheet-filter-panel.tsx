import type { ExcelSheetData } from '@shared/ipc'
import { useMemo } from 'react'
import type { ReactNode } from 'react'
import {
  ChevronDown,
  Filter,
  Layers,
  LayoutGrid,
  Table2,
  Workflow,
} from 'lucide-react'
import {
  Box,
  Button,
  Collapse,
  Group,
  NumberInput,
  Pill,
  SegmentedControl,
  Select,
  Text,
  Tooltip,
  TreeSelect,
} from '@mantine/core'
import type { TreeNodeData, TreeSelectRenderNodePayload } from '@mantine/core'

import { Field } from '@/components/field'
import { Panel, PanelBody, PanelHeader } from '@/components/panel'
import { SummaryHoverCard } from '@/components/summary-hover-card'
import type { SummaryDetailItem } from '@/components/summary-hover-card'
import {
  TreeGroupRow,
  TreeLeafRow,
  treeSelectClasses,
  useTreeSelectCapacity,
  useTreeSelectState,
} from '@/components/tree-select'
import { useSettingsStore } from '@/features/settings/settingsStore'
import {
  DEFAULT_EXCEL_HORIZONTAL_GROUP_SIZE,
  DEFAULT_EXCEL_VERTICAL_GROUP_SIZE,
  DEFAULT_PREFERENCES,
  EXCEL_LAYOUT_GROUP_SIZE_RANGE,
} from '@shared/ipc'
import { useShallow } from 'zustand/react/shallow'
import { useExcelSessionStore } from '../stores/excelSessionStore'

interface FlatTreeSelectFieldProps {
  label: string
  icon: ReactNode
  allNodeValue: string
  allNodeLabel: string
  options: string[]
  value: string[]
  onChange: (next: string[]) => void
  placeholder: string
  nothingFoundMessage: string
  ariaLabel: string
}

/**
 * 单根节点三态全选 TreeSelect（与扫描页 TreeSelect 视觉与交互完全对齐）。
 */
const FlatTreeSelectField = ({
  label,
  icon,
  allNodeValue,
  allNodeLabel,
  options,
  value,
  onChange,
  placeholder,
  nothingFoundMessage,
  ariaLabel,
}: FlatTreeSelectFieldProps) => {
  const hasValue = value.length > 0
  const {
    expandedValues,
    setExpandedValues,
    searchValue,
    setSearchValue,
    treeClassNames,
  } = useTreeSelectState(hasValue, [allNodeValue])
  const { containerRef, maxDisplayedValues, hasOverflow } =
    useTreeSelectCapacity(value)

  const selectedSet = useMemo(() => new Set(value), [value])

  const treeData = useMemo<TreeNodeData[]>(() => {
    if (options.length === 0) return []
    return [
      {
        value: allNodeValue,
        label: allNodeLabel,
        children: options.map((item) => ({
          value: item,
          label: item,
        })),
      },
    ]
  }, [allNodeLabel, allNodeValue, options])

  const handleDropdownOpen = () => {
    setExpandedValues([allNodeValue])
  }

  const handleTreeChange = (next: string[]) => {
    const picked = new Set(next)
    onChange(options.filter((item) => picked.has(item)))
  }

  const toggleAll = () => {
    const allSelected =
      options.length > 0 && options.every((item) => selectedSet.has(item))
    onChange(allSelected ? [] : options)
  }

  const renderNode = ({
    node,
    expanded,
    hasChildren,
    checked,
    expand,
  }: TreeSelectRenderNodePayload) => {
    if (node.value === allNodeValue) {
      const selectedCount = options.filter((item) =>
        selectedSet.has(item),
      ).length
      const allSelected = options.length > 0 && selectedCount === options.length
      const isIndeterminate = selectedCount > 0 && !allSelected

      return (
        <TreeGroupRow
          label={node.label}
          expanded={expanded}
          hasChildren={hasChildren}
          checked={allSelected}
          indeterminate={isIndeterminate}
          selectedCount={selectedCount}
          totalCount={options.length}
          onExpand={expand}
          onToggleGroup={toggleAll}
        />
      )
    }

    return <TreeLeafRow label={node.label} checked={checked} />
  }

  return (
    <Field
      label={label}
      icon={icon}
      count={`${value.length}/${options.length}`}
    >
      <Tooltip
        label={value.join('、')}
        disabled={!hasOverflow}
        multiline
        maw={320}
      >
        <Box ref={containerRef}>
          <TreeSelect
            mode="checkbox"
            checkedStrategy="child"
            withLines={false}
            data={treeData}
            value={value}
            onChange={handleTreeChange}
            expandedValues={expandedValues}
            onExpandedChange={setExpandedValues}
            onDropdownOpen={handleDropdownOpen}
            searchable
            searchValue={searchValue}
            onSearchChange={setSearchValue}
            clearable
            clearSearchOnChange={false}
            maxDropdownHeight={260}
            maxDisplayedValues={maxDisplayedValues}
            classNames={treeClassNames}
            renderPill={({ node }) => (
              <Pill className={treeSelectClasses.treePill}>{node.label}</Pill>
            )}
            renderNode={renderNode}
            placeholder={!hasValue ? placeholder : undefined}
            nothingFoundMessage={nothingFoundMessage}
            chevronAriaLabels={{ expand: '展开', collapse: '收起' }}
            aria-label={ariaLabel}
          />
        </Box>
      </Tooltip>
    </Field>
  )
}

interface SheetFilterPanelProps {
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
}

const EMPTY_SHEETS: ExcelSheetData[] = []

/**
 * 工作表筛选栏（对齐扫描页「扫描范围」：单 Panel + 收起摘要头 + 自适应多列网格）。
 */
const SheetFilterPanel = ({
  expanded,
  onExpandedChange,
}: SheetFilterPanelProps) => {
  const sheets = useExcelSessionStore(
    (state) => state.file?.sheets ?? EMPTY_SHEETS,
  )
  const hasProcessStructure = useExcelSessionStore(
    (state) => state.hasProcessStructure,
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
  const {
    sheetIndex,
    lines,
    defects,
    processes,
    selectedLines,
    selectedDefects,
    selectedProcesses,
    selectSheet,
    setSelectedLines,
    setSelectedDefects,
    setSelectedProcesses,
  } = useExcelSessionStore(
    useShallow((state) => ({
      sheetIndex: state.sheetIndex,
      lines: state.lines,
      defects: state.defects,
      processes: state.processes,
      selectedLines: state.selectedLines,
      selectedDefects: state.selectedDefects,
      selectedProcesses: state.selectedProcesses,
      selectSheet: state.selectSheet,
      setSelectedLines: state.setSelectedLines,
      setSelectedDefects: state.setSelectedDefects,
      setSelectedProcesses: state.setSelectedProcesses,
    })),
  )

  if (sheets.length === 0) return null

  const safeIndex =
    sheetIndex >= 0 && sheetIndex < sheets.length ? sheetIndex : 0
  const currentSheetName = sheets[safeIndex]?.name ?? ''
  const hasMultiSheets = sheets.length > 1
  const hasFilters = lines.size > 0 || defects.size > 0 || processes.length > 0

  if (!hasFilters && !hasMultiSheets && !hasProcessStructure) return null

  const activeProcesses = selectedProcesses ?? processes
  const allLinesSelected = lines.size > 0 && selectedLines.length === lines.size
  const allDefectsSelected =
    defects.size > 0 && selectedDefects.length === defects.size
  const allProcessesSelected =
    processes.length > 0 && activeProcesses.length === processes.length

  const lineList = Array.from(lines)
  const defectList = Array.from(defects)

  const summarySegments: string[] = [currentSheetName]
  const summaryItems: SummaryDetailItem[] = [
    { label: '工作表', value: currentSheetName },
  ]

  if (lines.size > 0) {
    if (selectedLines.length === 0) {
      summarySegments.push('未选线别')
      summaryItems.push({ label: '线别', value: '未选' })
    } else if (allLinesSelected) {
      summarySegments.push('全部线别')
      summaryItems.push({ label: '线别', value: selectedLines.join('、') })
    } else {
      summarySegments.push(`线别 ${selectedLines.length}/${lines.size}`)
      summaryItems.push({ label: '线别', value: selectedLines.join('、') })
    }
  }

  if (defects.size > 0) {
    if (selectedDefects.length === 0) {
      summarySegments.push('未选不良项')
      summaryItems.push({ label: '不良项', value: '未选' })
    } else if (allDefectsSelected) {
      summarySegments.push('全部不良项')
      summaryItems.push({ label: '不良项', value: selectedDefects.join('、') })
    } else {
      summarySegments.push(`不良项 ${selectedDefects.length}/${defects.size}`)
      summaryItems.push({ label: '不良项', value: selectedDefects.join('、') })
    }
  }

  if (processes.length > 0) {
    if (activeProcesses.length === 0) {
      summarySegments.push('未选工序')
      summaryItems.push({ label: '工序', value: '未选' })
    } else if (allProcessesSelected) {
      summarySegments.push('全部工序')
      summaryItems.push({ label: '工序', value: activeProcesses.join('、') })
    } else {
      summarySegments.push(`工序 ${activeProcesses.length}/${processes.length}`)
      summaryItems.push({ label: '工序', value: activeProcesses.join('、') })
    }
  }

  if (hasProcessStructure) {
    summarySegments.push(
      layoutDirection === 'vertical'
        ? `垂直 ${layoutGroupSize} 行`
        : `水平 ${layoutGroupSize} 列`,
    )
    summaryItems.push({
      label: '结果排列',
      value:
        layoutDirection === 'vertical'
          ? `垂直方向 · 排 ${layoutGroupSize} 行`
          : `水平方向 · 排 ${layoutGroupSize} 列`,
    })
  }

  return (
    <Panel variant="flat">
      <PanelHeader
        icon={<Filter size={14} strokeWidth={1.75} />}
        title={
          expanded ? (
            '筛选条件'
          ) : (
            <SummaryHoverCard items={summaryItems}>
              <Text fz="sm" fw={500} truncate className="tabular">
                {summarySegments.join(' · ')}
              </Text>
            </SummaryHoverCard>
          )
        }
        actions={
          <Button
            type="button"
            variant="light"
            color="gray"
            size="xs"
            rightSection={
              <ChevronDown
                size={14}
                strokeWidth={1.75}
                className="app-collapse-chevron"
                data-expanded={expanded ? 'true' : undefined}
              />
            }
            onClick={() => onExpandedChange(!expanded)}
          >
            {expanded ? '收起' : '修改筛选'}
          </Button>
        }
      />

      <Collapse expanded={expanded}>
        <PanelBody>
          <Box className={treeSelectClasses.filterGridWrap}>
            <Box className={treeSelectClasses.filterGrid}>
              {hasMultiSheets ? (
                <Box className={treeSelectClasses.filterCell}>
                  <Field
                    label="工作表"
                    icon={<Table2 size={15} strokeWidth={1.75} />}
                    count={`${safeIndex + 1}/${sheets.length}`}
                  >
                    <Select
                      value={String(safeIndex)}
                      onChange={(value) => {
                        if (value !== null) selectSheet(Number(value))
                      }}
                      data={sheets.map((item, index) => ({
                        value: String(index),
                        label: item.name,
                      }))}
                      maxDropdownHeight={260}
                      allowDeselect={false}
                      aria-label="选择要解析的工作表"
                    />
                  </Field>
                </Box>
              ) : null}

              {lines.size > 0 ? (
                <Box className={treeSelectClasses.filterCell}>
                  <FlatTreeSelectField
                    label="线别"
                    icon={<Filter size={15} strokeWidth={1.75} />}
                    allNodeValue="__all_lines__"
                    allNodeLabel="全部线别"
                    options={lineList}
                    value={selectedLines}
                    onChange={setSelectedLines}
                    placeholder="选择线别，支持搜索"
                    nothingFoundMessage="没有匹配的线别"
                    ariaLabel="选择线别"
                  />
                </Box>
              ) : null}

              {defects.size > 0 ? (
                <Box className={treeSelectClasses.filterCell}>
                  <FlatTreeSelectField
                    label="不良项"
                    icon={<Layers size={15} strokeWidth={1.75} />}
                    allNodeValue="__all_defects__"
                    allNodeLabel="全部不良项"
                    options={defectList}
                    value={selectedDefects}
                    onChange={setSelectedDefects}
                    placeholder="选择不良项，支持搜索"
                    nothingFoundMessage="没有匹配的不良项"
                    ariaLabel="选择不良项"
                  />
                </Box>
              ) : null}

              {processes.length > 0 ? (
                <Box className={treeSelectClasses.filterCell}>
                  <FlatTreeSelectField
                    label="工序"
                    icon={<Workflow size={15} strokeWidth={1.75} />}
                    allNodeValue="__all_processes__"
                    allNodeLabel="全部工序"
                    options={processes}
                    value={activeProcesses}
                    onChange={setSelectedProcesses}
                    placeholder="选择工序，支持搜索"
                    nothingFoundMessage="没有匹配的工序"
                    ariaLabel="选择工序"
                  />
                </Box>
              ) : null}

              {hasProcessStructure ? (
                <Box className={treeSelectClasses.filterCell}>
                  <Field
                    label="结果排列"
                    icon={<LayoutGrid size={15} strokeWidth={1.75} />}
                    count={
                      layoutDirection === 'vertical'
                        ? `排 ${layoutGroupSize} 行`
                        : `排 ${layoutGroupSize} 列`
                    }
                  >
                    <Group gap="xs" wrap="nowrap" w="100%">
                      <SegmentedControl
                        size="sm"
                        maw={120}
                        style={{ flexShrink: 0 }}
                        value={layoutDirection}
                        onChange={(value) => {
                          if (value === 'vertical' || value === 'horizontal') {
                            if (value === layoutDirection) return
                            void savePreferences({
                              excelLayoutDirection: value,
                              excelLayoutGroupSize:
                                value === 'horizontal'
                                  ? DEFAULT_EXCEL_HORIZONTAL_GROUP_SIZE
                                  : DEFAULT_EXCEL_VERTICAL_GROUP_SIZE,
                            })
                          }
                        }}
                        data={[
                          { label: '垂直', value: 'vertical' },
                          { label: '水平', value: 'horizontal' },
                        ]}
                        aria-label="选择结果排列方向"
                      />
                      <NumberInput
                        size="sm"
                        miw={76}
                        style={{ flex: 1 }}
                        min={EXCEL_LAYOUT_GROUP_SIZE_RANGE.min}
                        max={EXCEL_LAYOUT_GROUP_SIZE_RANGE.max}
                        step={EXCEL_LAYOUT_GROUP_SIZE_RANGE.step}
                        allowDecimal={false}
                        allowNegative={false}
                        clampBehavior="strict"
                        value={layoutGroupSize}
                        onChange={(value) => {
                          if (typeof value === 'number') {
                            void savePreferences({
                              excelLayoutGroupSize: value,
                            })
                          }
                        }}
                        suffix={layoutDirection === 'vertical' ? ' 行' : ' 列'}
                        aria-label={
                          layoutDirection === 'vertical'
                            ? '设置垂直排列行数'
                            : '设置水平排列列数'
                        }
                      />
                    </Group>
                  </Field>
                </Box>
              ) : null}
            </Box>
          </Box>
        </PanelBody>
      </Collapse>
    </Panel>
  )
}

export default SheetFilterPanel
