import { useState } from 'react'
import {
  Box,
  Button,
  Group,
  ScrollArea,
  Stack,
  Table,
  Text,
} from '@mantine/core'

import { COUNT_COLUMN_HEADER, TOTAL_ROW_LABEL } from '../pipeline'
import type { ExcelSheet } from '../types'
import classes from '../excel.module.css'

interface SheetTablePreviewProps {
  sheet: ExcelSheet
}

const DEFAULT_PREVIEW_ROWS = 100
const LOAD_MORE_STEP = 100

type DisplayRow =
  | { kind: 'spacer'; key: string }
  | { kind: 'data'; key: string; cells: (string | number | null)[] }

const isEmptyCell = (cell: string | number | null | undefined): boolean =>
  String(cell ?? '').trim() === ''

const SheetTablePreview = ({ sheet }: SheetTablePreviewProps) => {
  const [prevSheet, setPrevSheet] = useState(sheet)
  const [rowLimit, setRowLimit] = useState(DEFAULT_PREVIEW_ROWS)

  if (sheet !== prevSheet) {
    setPrevSheet(sheet)
    setRowLimit(DEFAULT_PREVIEW_ROWS)
  }

  if (sheet.data.length === 0) return null

  const totalDataRows = sheet.data.length
  let displayData = sheet.data
  let showRowTruncation = false
  let hiddenRowsCount = 0

  if (totalDataRows > rowLimit) {
    displayData = displayData.slice(0, rowLimit)
    showRowTruncation = true
    hiddenRowsCount = totalDataRows - rowLimit
  }

  const colCount = sheet.colCount || displayData[0]?.length || 0

  const displayRows: DisplayRow[] = []
  let prevWasSpacer = false
  displayData.forEach((row, index) => {
    const isRowEmpty = row.every((cell) => isEmptyCell(cell))
    if (isRowEmpty) {
      if (!prevWasSpacer) {
        displayRows.push({ kind: 'spacer', key: `spacer-${index}` })
        prevWasSpacer = true
      }
      return
    }
    prevWasSpacer = false
    displayRows.push({ kind: 'data', key: `row-${index}`, cells: row })
  })

  return (
    <Stack gap={0} w="100%" miw={0} style={{ flex: '1 1 0', minHeight: 0 }}>
      <Box className={classes.tableFrame}>
        <ScrollArea
          type="auto"
          scrollbarSize={8}
          style={{ flex: 1, minHeight: 0 }}
        >
          <Table highlightOnHover withColumnBorders={false}>
            <Table.Tbody>
              {displayRows.map((row) =>
                row.kind === 'spacer' ? (
                  <Table.Tr
                    key={row.key}
                    className={classes.spacerRow}
                    aria-hidden="true"
                  >
                    <Table.Td colSpan={colCount + 1} />
                  </Table.Tr>
                ) : (
                  <Table.Tr key={row.key}>
                    {row.cells.map((cell, cellIndex) => {
                      const mod = cellIndex % 3
                      if (mod === 2) {
                        return (
                          <Table.Td
                            key={cellIndex}
                            className={classes.spacerCol}
                            aria-hidden="true"
                          />
                        )
                      }

                      const pairBase = cellIndex - mod
                      const leftVal = String(row.cells[pairBase] ?? '').trim()
                      const rightVal = String(
                        row.cells[pairBase + 1] ?? '',
                      ).trim()
                      const isBlockHeader =
                        leftVal !== '' && rightVal === COUNT_COLUMN_HEADER
                      const isBlockTotal =
                        leftVal === TOTAL_ROW_LABEL && rightVal !== ''

                      const cellClassName = [
                        classes.cellNowrap,
                        mod === 0 ? classes.nameCol : classes.valueCol,
                        'tabular',
                        isBlockHeader ? classes.blockHeaderCell : '',
                        isBlockTotal ? classes.blockTotalCell : '',
                      ]
                        .filter(Boolean)
                        .join(' ')

                      return (
                        <Table.Td
                          key={cellIndex}
                          ta={mod === 1 ? 'right' : undefined}
                          className={cellClassName}
                        >
                          {cell}
                        </Table.Td>
                      )
                    })}
                    <Table.Td className={classes.ghostCol} aria-hidden="true" />
                    <Table.Td className={classes.ghostCol} aria-hidden="true" />
                  </Table.Tr>
                ),
              )}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Box>

      {showRowTruncation ? (
        <Group
          justify="space-between"
          gap="sm"
          wrap="wrap"
          className={classes.footer}
          pt="sm"
          mt="sm"
          style={{ flexShrink: 0 }}
        >
          <Text fz="xs" c="dimmed" className="tabular">
            当前预览前 {rowLimit} 行，还有 {hiddenRowsCount}{' '}
            行未显示（复制或导出时始终包含全量数据）
          </Text>
          <Group gap="xs">
            <Button
              type="button"
              variant="light"
              color="gray"
              size="compact-xs"
              onClick={() => setRowLimit((limit) => limit + LOAD_MORE_STEP)}
            >
              多显示 {Math.min(LOAD_MORE_STEP, hiddenRowsCount)} 行
            </Button>
            <Button
              type="button"
              variant="subtle"
              color="gray"
              size="compact-xs"
              onClick={() => setRowLimit(totalDataRows)}
            >
              显示全部
            </Button>
          </Group>
        </Group>
      ) : null}
    </Stack>
  )
}

export default SheetTablePreview
