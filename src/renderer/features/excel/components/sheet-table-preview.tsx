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

  const totalDataRows = Math.max(0, sheet.data.length - 1)
  let displayData = sheet.data
  let showRowTruncation = false
  let hiddenRowsCount = 0

  if (totalDataRows > rowLimit) {
    displayData = displayData.slice(0, rowLimit + 1)
    showRowTruncation = true
    hiddenRowsCount = totalDataRows - rowLimit
  }

  const headerRow = displayData[0]
  const rawDataRows = displayData.slice(1)

  const spacerCols = headerRow.map((cell) => isEmptyCell(cell))
  const countCols = headerRow.map(
    (cell) => String(cell ?? '').trim() === '数量',
  )

  const displayRows: DisplayRow[] = []
  let prevWasSpacer = false
  rawDataRows.forEach((row, index) => {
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
          <Table stickyHeader highlightOnHover withColumnBorders={false}>
            <Table.Thead>
              <Table.Tr>
                {headerRow.map((cell, index) =>
                  spacerCols[index] ? (
                    <Table.Th
                      key={index}
                      className={classes.spacerCol}
                      aria-hidden="true"
                    />
                  ) : (
                    <Table.Th
                      key={index}
                      ta={countCols[index] ? 'right' : undefined}
                      className={classes.cellNowrap}
                    >
                      {cell}
                    </Table.Th>
                  ),
                )}
              </Table.Tr>
            </Table.Thead>

            <Table.Tbody>
              {displayRows.map((row) =>
                row.kind === 'spacer' ? (
                  <Table.Tr
                    key={row.key}
                    className={classes.spacerRow}
                    aria-hidden="true"
                  >
                    <Table.Td colSpan={headerRow.length} />
                  </Table.Tr>
                ) : (
                  <Table.Tr key={row.key}>
                    {row.cells.map((cell, cellIndex) =>
                      spacerCols[cellIndex] ? (
                        <Table.Td
                          key={cellIndex}
                          className={classes.spacerCol}
                          aria-hidden="true"
                        />
                      ) : (
                        <Table.Td
                          key={cellIndex}
                          ta={countCols[cellIndex] ? 'right' : undefined}
                          className={`${classes.cellNowrap} tabular`}
                        >
                          {cell}
                        </Table.Td>
                      ),
                    )}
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
