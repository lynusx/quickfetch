import {
  Info,
  Pause,
  Play,
  RefreshCw,
  Square,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Collapse,
  ColorSwatch,
  Group,
  Loader,
  Progress,
  Stack,
  Table,
  Text,
  Tooltip,
} from '@mantine/core'

import { Panel } from '@/components/panel'
import { StickyCopyBar, useCopyTableSelection } from '@/features/copy'
import type { ScanCategory, ScanTask } from '@shared/ipc'

import { deriveScanTaskView, elapsedLabel } from '../scanReadModel'

const DOT_COLOR: Record<string, string> = {
  success: 'var(--mantine-color-green-6)',
  danger: 'var(--mantine-color-red-6)',
  warn: 'var(--mantine-color-yellow-6)',
  accent: 'var(--mantine-color-blue-6)',
  muted: 'var(--mantine-color-gray-6)',
}

const STATUS_TEXT_COLOR: Record<string, string> = {
  danger: 'red',
  warn: 'yellow.7',
  success: 'dimmed',
  muted: 'dimmed',
}

interface ScanTaskPanelProps {
  category: ScanCategory
  task: ScanTask
  creating: boolean
  acting: boolean
  busy: boolean
  canStart: boolean
  startDisabledReason?: string | null
  error?: string | null
  other?: ScanTask | null
  otherLabel?: string | null
  networkHint: string
  showToast: (
    title: string,
    message: string,
    type: 'success' | 'error' | 'info',
  ) => void
  onStart: () => void
  onPause: () => void
  onResume: () => void
  onCancel: () => void
  onClear: () => void
}

/**
 * 扫描与就地复制统一单列任务流（Single-Column Task Stream）。
 */
export const ScanTaskPanel = ({
  category,
  task,
  creating,
  acting,
  busy,
  canStart,
  startDisabledReason,
  error,
  other,
  otherLabel,
  networkHint,
  showToast,
  onStart,
  onPause,
  onResume,
  onCancel,
  onClear,
}: ScanTaskPanelProps) => {
  const view = deriveScanTaskView(task)
  const {
    machines,
    selectableMachines,
    allSelectableChecked,
    someSelectableChecked,
    locked: copyLocked,
    toggleAll,
    toggleMachine,
  } = useCopyTableSelection(category, task)

  const selectableSet = new Set(selectableMachines)

  const metricsSummary = (
    <Group gap="sm" wrap="wrap" className="tabular">
      <Text fz="sm" c="dimmed">
        命中{' '}
        <Text span fz="sm" fw={700} c="var(--mantine-color-text)">
          {task.totalImages.toLocaleString()} 张
        </Text>
      </Text>
      <Text fz="sm" c="dimmed">
        用时 {elapsedLabel(task)}
      </Text>
      {task.progress.dirsScanned > 0 ? (
        <Text fz="sm" c="dimmed">
          目录 {task.progress.dirsScanned.toLocaleString()}
        </Text>
      ) : null}
    </Group>
  )

  const progressHeadline =
    task.status === 'paused'
      ? '扫描已暂停'
      : [
          view.phaseDescription || '正在扫描…',
          view.machinesPending > 0 ? `等待 ${view.machinesPending} 台` : null,
          view.etaText ? `剩余 ${view.etaText}` : null,
        ]
          .filter(Boolean)
          .join(' · ')

  const hasCallout = Boolean(
    other ||
    (error ?? task.error) ||
    (task.status === 'completed' && task.totalImages === 0) ||
    (task.status === 'paused' && task.pauseReason === 'network'),
  )

  const rescanButton = (
    <Button
      type="button"
      size="xs"
      onClick={onStart}
      disabled={!canStart}
      loading={creating}
      leftSection={<RefreshCw size={13} strokeWidth={1.75} />}
    >
      重新扫描
    </Button>
  )

  const clearButton = (
    <Button
      type="button"
      size="xs"
      variant="light"
      color="gray"
      disabled={copyLocked}
      onClick={onClear}
      aria-label="清除扫描结果"
      leftSection={<Trash2 size={13} strokeWidth={1.75} />}
    >
      清除
    </Button>
  )

  return (
    <Stack gap="md">
      <Panel p="md">
        <Stack gap="md">
          {busy ? (
            <Stack gap="xs">
              <Group justify="space-between" gap="sm" wrap="nowrap">
                <Group gap="xs" miw={0}>
                  {task.status !== 'paused' ? <Loader size={14} /> : null}
                  <Text fz="sm" fw={500} truncate>
                    {progressHeadline}
                  </Text>
                </Group>
                <Text fz="sm" fw={700} className="tabular">
                  {task.progress.percent}%
                </Text>
              </Group>

              <Progress
                value={task.progress.percent}
                size="sm"
                color={task.status === 'paused' ? 'yellow' : undefined}
                animated={task.status === 'running'}
              />

              <Group justify="space-between" gap="sm" wrap="wrap">
                {metricsSummary}
                <Group gap="xs">
                  {task.status === 'paused' ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="light"
                      disabled={acting}
                      leftSection={<Play size={13} strokeWidth={1.75} />}
                      onClick={onResume}
                    >
                      继续
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="xs"
                      variant="light"
                      onClick={onPause}
                      disabled={acting || task.status !== 'running'}
                      leftSection={<Pause size={13} strokeWidth={1.75} />}
                    >
                      暂停
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="xs"
                    variant="light"
                    color="red"
                    disabled={acting}
                    leftSection={<Square size={13} strokeWidth={1.75} />}
                    onClick={onCancel}
                  >
                    取消
                  </Button>
                </Group>
              </Group>
            </Stack>
          ) : (
            <Group justify="space-between" gap="sm" wrap="wrap">
              {metricsSummary}
              <Group gap="xs">
                {!canStart && startDisabledReason ? (
                  <Tooltip label={startDisabledReason}>
                    <Box component="span" tabIndex={0}>
                      {rescanButton}
                    </Box>
                  </Tooltip>
                ) : (
                  rescanButton
                )}
                {copyLocked ? (
                  <Tooltip label="复制进行中，请先等待或取消当前复制">
                    <Box component="span" tabIndex={0}>
                      {clearButton}
                    </Box>
                  </Tooltip>
                ) : (
                  clearButton
                )}
              </Group>
            </Group>
          )}

          <Collapse expanded={hasCallout} keepMounted={false}>
            <Stack gap="xs">
              {other && otherLabel ? (
                <Alert
                  color="blue"
                  variant="light"
                  py="xs"
                  icon={<Info size={14} strokeWidth={1.75} />}
                >
                  <Text fz="xs">
                    <Text span fw={600}>
                      另一类扫描正在进行：
                    </Text>{' '}
                    {otherLabel}
                  </Text>
                </Alert>
              ) : null}

              {task.status === 'completed' && task.totalImages === 0 ? (
                <Alert
                  color="yellow"
                  variant="light"
                  py="xs"
                  icon={<Info size={14} strokeWidth={1.75} />}
                >
                  <Text fz="xs">
                    <Text span fw={600}>
                      没有命中图片：
                    </Text>
                    请检查机台、日期、班次与类型；下方各机台列出了具体原因。
                  </Text>
                </Alert>
              ) : null}

              {task.status === 'paused' && task.pauseReason === 'network' ? (
                <Alert
                  color="red"
                  variant="light"
                  py="xs"
                  icon={<TriangleAlert size={14} strokeWidth={1.75} />}
                >
                  <Text fz="xs">
                    <Text span fw={600}>
                      网络不通，任务已暂停：
                    </Text>{' '}
                    {networkHint}
                  </Text>
                </Alert>
              ) : null}

              {(error ?? task.error) ? (
                <Alert
                  color="red"
                  variant="light"
                  py="xs"
                  icon={<TriangleAlert size={14} strokeWidth={1.75} />}
                >
                  <Text fz="xs">
                    <Text span fw={600}>
                      扫描失败：
                    </Text>{' '}
                    {error ?? task.error}
                  </Text>
                </Alert>
              ) : null}
            </Stack>
          </Collapse>

          {task.status !== 'pending' && view.rows.length > 0 ? (
            <Table.ScrollContainer minWidth={480}>
              <Table withTableBorder highlightOnHover layout="fixed">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th w={40}>
                      <Tooltip label="全选/取消已命中的机台">
                        <Box
                          component="span"
                          style={{ display: 'inline-flex' }}
                        >
                          <Checkbox
                            size="xs"
                            checked={allSelectableChecked}
                            indeterminate={
                              !allSelectableChecked && someSelectableChecked
                            }
                            disabled={
                              copyLocked || selectableMachines.length === 0
                            }
                            onChange={(event) =>
                              toggleAll(event.currentTarget.checked)
                            }
                            aria-label="全选或取消已命中的机台"
                          />
                        </Box>
                      </Tooltip>
                    </Table.Th>
                    <Table.Th w="24%">机台</Table.Th>
                    <Table.Th>状态</Table.Th>
                    <Table.Th ta="right" w={84}>
                      数量
                    </Table.Th>
                    <Table.Th ta="right" w={96}>
                      大小
                    </Table.Th>
                    <Table.Th ta="right" w={84}>
                      用时
                    </Table.Th>
                  </Table.Tr>
                </Table.Thead>

                <Table.Tbody>
                  {view.rows.map((row) => {
                    const hasImages = selectableSet.has(row.machine)
                    const isChecked = machines.includes(row.machine)
                    const rowClickable = hasImages && !copyLocked
                    const statusContent = (
                      <Group gap="xs" wrap="nowrap" miw={0}>
                        {row.scanning ? (
                          <Loader size={12} />
                        ) : (
                          <ColorSwatch
                            color={DOT_COLOR[row.tone] ?? DOT_COLOR.muted}
                            size={7}
                            withShadow={false}
                            style={{ flexShrink: 0 }}
                          />
                        )}
                        <Text
                          fz="sm"
                          c={
                            row.scanning
                              ? 'dimmed'
                              : (STATUS_TEXT_COLOR[row.tone] ?? 'dimmed')
                          }
                          truncate
                        >
                          {row.statusText}
                        </Text>
                      </Group>
                    )

                    return (
                      <Table.Tr
                        key={row.machine}
                        onClick={
                          rowClickable
                            ? () => toggleMachine(row.machine, !isChecked)
                            : undefined
                        }
                        style={{
                          cursor: rowClickable ? 'pointer' : undefined,
                        }}
                      >
                        <Table.Td onClick={(event) => event.stopPropagation()}>
                          <Checkbox
                            size="xs"
                            checked={isChecked}
                            disabled={!hasImages || copyLocked}
                            aria-label={`选择机台 ${row.machine}`}
                            onChange={(event) =>
                              toggleMachine(
                                row.machine,
                                event.currentTarget.checked,
                              )
                            }
                          />
                        </Table.Td>
                        <Table.Td>
                          <Text fz="xs" ff="monospace" truncate>
                            {row.machine}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          {row.detail ? (
                            <Tooltip label={row.detail}>
                              {statusContent}
                            </Tooltip>
                          ) : (
                            statusContent
                          )}
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text
                            fz="sm"
                            fw={500}
                            className="tabular"
                            c={hasImages ? undefined : 'dimmed'}
                          >
                            {row.imagesText}
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text fz="sm" c="dimmed" className="tabular">
                            {row.sizeText}
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text fz="sm" c="dimmed" className="tabular">
                            {row.elapsedText}
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    )
                  })}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          ) : null}
        </Stack>
      </Panel>

      <StickyCopyBar
        category={category}
        visible={task.totalImages > 0}
        showToast={showToast}
      />
    </Stack>
  )
}
