import {
  Ban,
  Check,
  ChevronDown,
  ChevronUp,
  Filter,
  Layers,
  Table2,
} from 'lucide-react'
import {
  Box,
  Button,
  Checkbox,
  Collapse,
  Flex,
  Group,
  ScrollArea,
  Select,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core'

import { Field } from '@/components/field'
import { Panel, PanelBody, PanelHeader } from '@/components/panel'
import { useExcelStore } from '../stores/excelStore'
import { useSheetFilterStore } from '../stores/sheetFilterStore'

const INLINE_SCROLL_THRESHOLD = 24

interface InlineCheckboxListProps {
  options: string[]
  value: string[]
  onChange: (next: string[]) => void
}

const InlineCheckboxList = ({
  options,
  value,
  onChange,
}: InlineCheckboxListProps) => {
  const handleChange = (next: string[]) => {
    const picked = new Set(next)
    onChange(options.filter((item) => picked.has(item)))
  }

  const list = (
    <Checkbox.Group value={value} onChange={handleChange}>
      <Flex wrap="wrap" align="center" columnGap="md" rowGap="xs">
        {options.map((item) => (
          <Checkbox key={item} value={item} label={item} size="xs" />
        ))}
      </Flex>
    </Checkbox.Group>
  )

  if (options.length > INLINE_SCROLL_THRESHOLD) {
    return (
      <ScrollArea.Autosize mah={222} type="auto" scrollbarSize={6}>
        <Box p="xs">{list}</Box>
      </ScrollArea.Autosize>
    )
  }

  return list
}

interface SheetFilterPanelProps {
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
}

/**
 * 工作表筛选栏（单 Panel + 持久化头部 + 单 Collapse，收起后仍可直接切换工作表）。
 */
const SheetFilterPanel = ({
  expanded,
  onExpandedChange,
}: SheetFilterPanelProps) => {
  const sheets = useExcelStore((state) => state.file?.sheets ?? [])
  const {
    sheetIndex,
    lines,
    defects,
    selectedLines,
    selectedDefects,
    selectSheet,
    setSelectedLines,
    setSelectedDefects,
  } = useSheetFilterStore()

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

  const lineList = Array.from(lines)
  const defectList = Array.from(defects)

  const summarySegments: string[] = []
  const tooltipParts = [`工作表：${currentSheetName}`]

  if (lines.size > 0) {
    if (selectedLines.length === 0) {
      summarySegments.push('未选线别')
      tooltipParts.push('线别：未选')
    } else if (allLinesSelected) {
      summarySegments.push('全部线别')
      tooltipParts.push(`线别：全部（${lines.size}）`)
    } else {
      summarySegments.push(`线别 ${selectedLines.length}/${lines.size}`)
      tooltipParts.push(`线别：${selectedLines.join('、')}`)
    }
  }

  if (defects.size > 0) {
    if (selectedDefects.length === 0) {
      summarySegments.push('未选不良项')
      tooltipParts.push('不良项：未选')
    } else if (allDefectsSelected) {
      summarySegments.push('全部不良项')
      tooltipParts.push(`不良项：全部（${defects.size}）`)
    } else {
      summarySegments.push(`不良项 ${selectedDefects.length}/${defects.size}`)
      tooltipParts.push(`不良项：${selectedDefects.join('、')}`)
    }
  }

  const summaryTooltip = tooltipParts.join(' · ')

  const headerTitle = hasMultiSheets ? (
    <Group gap="xs" wrap="nowrap" miw={0}>
      <Select
        value={String(safeIndex)}
        onChange={(value) => {
          if (value !== null) selectSheet(Number(value))
        }}
        data={sheets.map((item, index) => ({
          value: String(index),
          label: item.name,
        }))}
        allowDeselect={false}
        size="xs"
        maw={260}
        aria-label="选择要解析的工作表"
      />
      <Text fz="xs" c="dimmed" className="tabular" style={{ flexShrink: 0 }}>
        {safeIndex + 1}/{sheets.length}
      </Text>
    </Group>
  ) : (
    currentSheetName
  )

  return (
    <Panel>
      <PanelHeader
        icon={<Table2 size={14} strokeWidth={1.75} />}
        title={headerTitle}
        pb={!hasFilters || !expanded ? 'md' : undefined}
        actions={
          hasFilters ? (
            <Group gap="sm" wrap="nowrap" miw={0}>
              {!expanded && summarySegments.length > 0 ? (
                <Tooltip label={summaryTooltip}>
                  <Text
                    fz="xs"
                    c="dimmed"
                    truncate
                    maw={260}
                    className="tabular"
                  >
                    {summarySegments.join(' · ')}
                  </Text>
                </Tooltip>
              ) : null}
              <Button
                type="button"
                variant="light"
                color="gray"
                size="xs"
                rightSection={
                  expanded ? (
                    <ChevronUp size={14} strokeWidth={1.75} />
                  ) : (
                    <ChevronDown size={14} strokeWidth={1.75} />
                  )
                }
                onClick={() => onExpandedChange(!expanded)}
                style={{ flexShrink: 0 }}
              >
                {expanded ? '收起' : '展开筛选'}
              </Button>
            </Group>
          ) : undefined
        }
      />

      {hasFilters ? (
        <Collapse expanded={expanded}>
          <PanelBody>
            <Stack gap="md">
              {lines.size > 0 ? (
                <Field
                  label="线别"
                  icon={<Filter size={15} strokeWidth={1.75} />}
                  count={`${selectedLines.length}/${lines.size}`}
                  actions={
                    <Button
                      type="button"
                      variant="light"
                      color="gray"
                      size="xs"
                      leftSection={
                        allLinesSelected ? (
                          <Ban size={14} strokeWidth={1.75} />
                        ) : (
                          <Check size={14} strokeWidth={1.75} />
                        )
                      }
                      onClick={() =>
                        setSelectedLines(allLinesSelected ? [] : lineList)
                      }
                    >
                      {allLinesSelected ? '清空' : '全选'}
                    </Button>
                  }
                >
                  <InlineCheckboxList
                    options={lineList}
                    value={selectedLines}
                    onChange={setSelectedLines}
                  />
                </Field>
              ) : null}

              {defects.size > 0 ? (
                <Field
                  label="不良项"
                  icon={<Layers size={15} strokeWidth={1.75} />}
                  count={`${selectedDefects.length}/${defects.size}`}
                  actions={
                    <Button
                      type="button"
                      variant="light"
                      color="gray"
                      size="xs"
                      leftSection={
                        allDefectsSelected ? (
                          <Ban size={14} strokeWidth={1.75} />
                        ) : (
                          <Check size={14} strokeWidth={1.75} />
                        )
                      }
                      onClick={() =>
                        setSelectedDefects(allDefectsSelected ? [] : defectList)
                      }
                    >
                      {allDefectsSelected ? '清空' : '全选'}
                    </Button>
                  }
                >
                  <InlineCheckboxList
                    options={defectList}
                    value={selectedDefects}
                    onChange={setSelectedDefects}
                  />
                </Field>
              ) : null}
            </Stack>
          </PanelBody>
        </Collapse>
      ) : null}
    </Panel>
  )
}

export default SheetFilterPanel
