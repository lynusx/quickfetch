import type { ExcelSheetData } from '@shared/ipc'
import { startTransition, useMemo } from 'react'
import { ChevronDown } from 'lucide-react'
import {
  Box,
  Button,
  Collapse,
  Pill,
  Select,
  Text,
  Tooltip,
  TreeSelect,
  UnstyledButton,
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
import { useShallow } from 'zustand/react/shallow'
import { useExcelSessionStore } from '../stores/excelSessionStore'

export interface FlatTreeSelectControlProps {
  allNodeValue: string
  allNodeLabel: string
  options: string[]
  value: string[]
  onChange: (next: string[]) => void
  placeholder: string
  nothingFoundMessage: string
  ariaLabel: string
  size?: 'xs' | 'sm'
}

/**
 * 单根节点三态全选 TreeSelect 控件内核（供上方筛选网格与表格工具栏共用）。
 */
export const FlatTreeSelectControl = ({
  allNodeValue,
  allNodeLabel,
  options,
  value,
  onChange,
  placeholder,
  nothingFoundMessage,
  ariaLabel,
  size = 'sm',
}: FlatTreeSelectControlProps) => {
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
  const selectedCount = useMemo(() => {
    let count = 0
    for (const item of options) {
      if (selectedSet.has(item)) count += 1
    }
    return count
  }, [options, selectedSet])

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
    const allSelected = options.length > 0 && selectedCount === options.length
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
    <Tooltip
      label={value.join('、')}
      disabled={!hasOverflow}
      multiline
      maw={320}
    >
      <Box ref={containerRef} style={{ flex: '1 1 0', minWidth: 0 }}>
        <TreeSelect
          size={size}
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
            <Pill
              size={size === 'xs' ? 'xs' : undefined}
              className={treeSelectClasses.treePill}
            >
              {node.label}
            </Pill>
          )}
          renderNode={renderNode}
          placeholder={!hasValue ? placeholder : undefined}
          nothingFoundMessage={nothingFoundMessage}
          chevronAriaLabels={{ expand: '展开', collapse: '收起' }}
          aria-label={ariaLabel}
        />
      </Box>
    </Tooltip>
  )
}

interface FlatTreeSelectFieldProps extends Omit<
  FlatTreeSelectControlProps,
  'size'
> {
  label: string
}

const FlatTreeSelectField = ({
  label,
  value,
  options,
  ...rest
}: FlatTreeSelectFieldProps) => (
  <Field label={label} count={`${value.length}/${options.length}`}>
    <FlatTreeSelectControl value={value} options={options} {...rest} />
  </Field>
)

interface SheetFilterPanelProps {
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
}

const EMPTY_SHEETS: ExcelSheetData[] = []

/**
 * 工作表筛选栏（对齐扫描页「扫描范围」：单 Panel + 可点击收起摘要头 + 自适应多列网格）。
 */
const SheetFilterPanel = ({
  expanded,
  onExpandedChange,
}: SheetFilterPanelProps) => {
  const sheets = useExcelSessionStore(
    (state) => state.file?.sheets ?? EMPTY_SHEETS,
  )
  const {
    sheetIndex,
    lines,
    defects,
    selectedLines,
    selectedDefects,
    selectSheet,
    setSelectedLines,
    setSelectedDefects,
  } = useExcelSessionStore(
    useShallow((state) => ({
      sheetIndex: state.sheetIndex,
      lines: state.lines,
      defects: state.defects,
      selectedLines: state.selectedLines,
      selectedDefects: state.selectedDefects,
      selectSheet: state.selectSheet,
      setSelectedLines: state.setSelectedLines,
      setSelectedDefects: state.setSelectedDefects,
    })),
  )

  const lineList = useMemo(() => Array.from(lines), [lines])
  const defectList = useMemo(() => Array.from(defects), [defects])

  if (sheets.length === 0) return null

  const safeIndex =
    sheetIndex >= 0 && sheetIndex < sheets.length ? sheetIndex : 0
  const currentSheetName = sheets[safeIndex]?.name ?? ''
  const hasMultiSheets = sheets.length > 1
  const hasFilters = lines.size > 0 || defects.size > 0

  if (!hasFilters && !hasMultiSheets) return null

  const allLinesSelected = lines.size > 0 && selectedLines.length === lines.size
  const allDefectsSelected =
    defects.size > 0 && selectedDefects.length === defects.size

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

  return (
    <Panel variant="flat">
      <PanelHeader
        title={
          expanded ? (
            '筛选条件'
          ) : (
            <SummaryHoverCard items={summaryItems}>
              <UnstyledButton
                type="button"
                onClick={() => onExpandedChange(true)}
                style={{
                  display: 'block',
                  maxWidth: '100%',
                  minWidth: 0,
                  textAlign: 'left',
                }}
              >
                <Text fz="sm" fw={500} truncate className="tabular">
                  {summarySegments.join(' · ')}
                </Text>
              </UnstyledButton>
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
                  <Field label="工作表">
                    <Select
                      value={String(safeIndex)}
                      onChange={(value) => {
                        if (value !== null) {
                          startTransition(() => selectSheet(Number(value)))
                        }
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
                    allNodeValue="__all_lines__"
                    allNodeLabel="全部线别"
                    options={lineList}
                    value={selectedLines}
                    onChange={setSelectedLines}
                    placeholder="选择线别"
                    nothingFoundMessage="没有匹配的线别"
                    ariaLabel="选择线别"
                  />
                </Box>
              ) : null}

              {defects.size > 0 ? (
                <Box className={treeSelectClasses.filterCell}>
                  <FlatTreeSelectField
                    label="不良项"
                    allNodeValue="__all_defects__"
                    allNodeLabel="全部不良项"
                    options={defectList}
                    value={selectedDefects}
                    onChange={setSelectedDefects}
                    placeholder="选择不良项"
                    nothingFoundMessage="没有匹配的不良项"
                    ariaLabel="选择不良项"
                  />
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
