import { Link } from 'react-router'
import {
  CircleCheck,
  Download,
  ExternalLink,
  FolderOpen,
  Pause,
  Play,
  RotateCcw,
  Square,
  TriangleAlert,
} from 'lucide-react'
import {
  Alert,
  Box,
  Button,
  Collapse,
  Group,
  Loader,
  Paper,
  Progress,
  RollingNumber,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  Tooltip,
  Transition,
  useComputedColorScheme,
} from '@mantine/core'
import { useDisclosure, useReducedMotion } from '@mantine/hooks'

import { ConfirmModal } from '@/components/confirm-modal'
import { ROUTES } from '@/routes/paths'
import { formatTransferSpeed } from '@/utils/common'
import type { ScanCategory } from '@shared/ipc'
import {
  COPY_CONFLICT_LABEL,
  COPY_LAYOUT_LABEL,
  canCopyScanStatus,
} from '@shared/ipc'
import { networkHintFor } from '@shared/networkHint'

import { previewSizeLabel, previewSizeNumeric } from './copyReadModel'
import { useImageCopy } from './useImageCopy'

interface StickyCopyBarProps {
  category: ScanCategory
  visible: boolean
  showToast: (
    title: string,
    message: string,
    type: 'success' | 'error' | 'info',
  ) => void
}

/**
 * 单列任务流底部的吸底复制操作栏（含重名覆盖确认弹窗与部分失败明细折叠区）。
 */
export const StickyCopyBar = ({
  category,
  visible,
  showToast,
}: StickyCopyBarProps) => {
  const {
    task: copyTask,
    machineStats,
    preview,
    previewing,
    busy: copyBusy,
    error: copyError,
    layout,
    conflict,
    showFailures,
    setShowFailures,
    readModel,
    canCopy,
    scanStatus,
    refreshPreview,
    handleStart,
    handlePause,
    handleResume,
    handleCancel,
    handleRetry,
    handleReveal,
    handlePickTarget,
  } = useImageCopy({ category, showToast })

  const [
    confirmOverwrite,
    { open: openConfirmOverwrite, close: closeConfirmOverwrite },
  ] = useDisclosure(false)
  const reducedMotion = useReducedMotion()
  const isDark = useComputedColorScheme('light') === 'dark'

  const {
    selectedCount,
    pickedCount,
    running: copyRunning,
    paused: copyPaused,
    finished: copyFinished,
    activeDir,
    done: copyDone,
    percent: copyPercent,
  } = readModel

  const copyNetworkPaused = copyPaused && copyTask?.pauseReason === 'network'
  const sizeLabel = previewSizeLabel(preview, previewing)
  const sizeNumeric = previewSizeNumeric(preview)
  const failedCount = copyTask?.progress.failed ?? 0
  const hasCopyFailures = copyFinished && failedCount > 0
  const copySucceededClean =
    copyFinished && copyTask?.status === 'completed' && failedCount === 0
  const overwritePreviewPending = conflict === 'overwrite' && previewing
  const startDisabled = !canCopy || copyBusy || overwritePreviewPending

  const startDisabledReason =
    !scanStatus || !canCopyScanStatus(scanStatus)
      ? '扫描完成后可开始复制'
      : pickedCount === 0
        ? '请至少勾选一台已命中机台'
        : !activeDir
          ? '请先选择目标目录'
          : overwritePreviewPending
            ? '正在检查目标目录重名冲突…'
            : null

  const handleStartClick = () => {
    if (startDisabled) return
    if (conflict === 'overwrite' && preview && preview.conflicts > 0) {
      openConfirmOverwrite()
      return
    }
    void handleStart()
  }

  const handleErrorRetry = () => {
    if (copyTask && copyTask.failures.length > 0) {
      void handleRetry()
    } else if (canCopy) {
      handleStartClick()
    } else {
      void refreshPreview()
    }
  }

  const startButton = (
    <Button
      type="button"
      size="sm"
      disabled={startDisabled}
      onClick={handleStartClick}
      leftSection={
        copyBusy ? (
          <Loader size={13} color="white" />
        ) : (
          <Download size={14} strokeWidth={1.75} />
        )
      }
    >
      {copyFinished ? '重新复制' : '开始复制'}
    </Button>
  )

  return (
    <>
      <Transition
        mounted={visible}
        transition="slide-up"
        duration={reducedMotion ? 0 : 180}
        timingFunction="cubic-bezier(0.2, 0, 0, 1)"
      >
        {(transitionStyles) => (
          <Box style={{ ...transitionStyles, zIndex: 1 }}>
            <Paper
              shadow="sm"
              py="sm"
              px="md"
              bg="var(--mantine-color-body)"
              style={{
                borderRadius:
                  'var(--mantine-radius-sm) var(--mantine-radius-sm) 0 0',
                ...(isDark
                  ? {
                      border: '1px solid var(--mantine-color-dark-5)',
                      borderBottom: 'none',
                    }
                  : {}),
              }}
            >
              <Box
                key={copyRunning || copyPaused ? 'progress' : 'idle'}
                className="app-fade-enter"
              >
                {!copyRunning && !copyPaused ? (
                  <>
                    <Stack gap="sm">
                      <Group gap="xs" wrap="wrap" miw={0}>
                        <TextInput
                          value={activeDir ?? ''}
                          placeholder="点击选择复制目标目录…"
                          aria-label="复制目标目录"
                          variant="filled"
                          readOnly
                          title={activeDir || undefined}
                          disabled={copyBusy}
                          leftSection={
                            <FolderOpen size={14} strokeWidth={1.75} />
                          }
                          leftSectionPointerEvents="none"
                          onClick={() => void handlePickTarget()}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault()
                              void handlePickTarget()
                            }
                          }}
                          styles={{
                            input: {
                              fontFamily:
                                'var(--mantine-font-family-monospace)',
                              cursor: copyBusy ? 'not-allowed' : 'pointer',
                            },
                          }}
                          style={{ flex: '1 1 220px', minWidth: 0 }}
                        />

                        <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
                          <Button
                            variant="light"
                            color="gray"
                            type="button"
                            disabled={copyBusy}
                            onClick={() => void handlePickTarget()}
                          >
                            {activeDir ? '更换目录' : '选择目录'}
                          </Button>

                          {activeDir && copyFinished ? (
                            <Tooltip label="在文件资源管理器中打开目标目录">
                              <Button
                                variant="light"
                                color="gray"
                                type="button"
                                onClick={() => void handleReveal()}
                                leftSection={
                                  <ExternalLink size={14} strokeWidth={1.75} />
                                }
                              >
                                打开
                              </Button>
                            </Tooltip>
                          ) : null}

                          {startDisabled && startDisabledReason ? (
                            <Tooltip label={startDisabledReason}>
                              <Box component="span" tabIndex={0}>
                                {startButton}
                              </Box>
                            </Tooltip>
                          ) : (
                            startButton
                          )}
                        </Group>
                      </Group>

                      <Group justify="space-between" gap="xs" wrap="wrap">
                        <Group gap="xs" wrap="wrap">
                          <Text fz="sm" c="dimmed" className="tabular">
                            已选{' '}
                            <RollingNumber
                              value={selectedCount}
                              animationDuration={reducedMotion ? 0 : 220}
                              tabularNumbers
                            />
                            /{machineStats.length} 台 ·{' '}
                            <RollingNumber
                              value={pickedCount}
                              animationDuration={reducedMotion ? 0 : 220}
                              tabularNumbers
                            />{' '}
                            张
                            {sizeNumeric ? (
                              <Text
                                component="span"
                                inherit
                                style={{
                                  opacity: previewing ? 0.55 : 1,
                                  transition:
                                    'opacity 150ms cubic-bezier(0.2, 0, 0, 1)',
                                }}
                              >
                                {' · 预估 '}
                                <RollingNumber
                                  value={sizeNumeric.value}
                                  decimalScale={sizeNumeric.decimals}
                                  fixedDecimalScale={sizeNumeric.decimals > 0}
                                  animationDuration={reducedMotion ? 0 : 220}
                                  tabularNumbers
                                />{' '}
                                <Text
                                  component="span"
                                  inherit
                                  key={sizeNumeric.unit}
                                  className="app-fade-enter"
                                >
                                  {sizeNumeric.unit}
                                </Text>
                              </Text>
                            ) : sizeLabel ? (
                              ` · 预估 ${sizeLabel}`
                            ) : null}{' '}
                            · {COPY_LAYOUT_LABEL[layout]} ·{' '}
                            {COPY_CONFLICT_LABEL[conflict]}
                          </Text>
                          {copySucceededClean && copyTask ? (
                            <Group gap={4}>
                              <CircleCheck
                                size={14}
                                strokeWidth={1.75}
                                color="var(--mantine-color-green-6)"
                              />
                              <Text fz="sm" c="green" className="tabular">
                                已复制 {copyTask.progress.copied} 张
                                {copyTask.progress.alreadyExists > 0
                                  ? ` · 已存在 ${copyTask.progress.alreadyExists}`
                                  : ''}
                                {copyTask.progress.skipped > 0
                                  ? ` · 跳过 ${copyTask.progress.skipped}`
                                  : ''}
                              </Text>
                            </Group>
                          ) : null}
                        </Group>
                        <Button
                          variant="subtle"
                          color="gray"
                          size="xs"
                          component={Link}
                          to={ROUTES.SETTINGS}
                        >
                          设置
                        </Button>
                      </Group>
                    </Stack>

                    <Collapse
                      expanded={Boolean(hasCopyFailures && copyTask)}
                      keepMounted={false}
                      transitionDuration={180}
                    >
                      {copyTask ? (
                        <Box pt="sm">
                          <Alert
                            color="yellow"
                            variant="light"
                            py="xs"
                            icon={
                              <TriangleAlert size={14} strokeWidth={1.75} />
                            }
                          >
                            <Group justify="space-between" gap="xs" wrap="wrap">
                              <Text fz="xs">
                                已复制 {copyTask.progress.copied} 张，
                                <Text span fw={600}>
                                  {failedCount} 张复制失败
                                </Text>
                                {copyTask.progress.alreadyExists > 0
                                  ? `（已存在 ${copyTask.progress.alreadyExists}）`
                                  : ''}
                              </Text>
                              <Group gap="xs" style={{ flexShrink: 0 }}>
                                {copyTask.failures.length > 0 ? (
                                  <Button
                                    type="button"
                                    variant="subtle"
                                    color="gray"
                                    size="compact-xs"
                                    onClick={() =>
                                      setShowFailures(!showFailures)
                                    }
                                  >
                                    {showFailures ? '收起明细' : '查看明细'}
                                  </Button>
                                ) : null}
                                <Button
                                  type="button"
                                  variant="light"
                                  color="red"
                                  size="compact-xs"
                                  disabled={copyBusy}
                                  leftSection={
                                    <RotateCcw size={12} strokeWidth={1.75} />
                                  }
                                  onClick={() => void handleRetry()}
                                >
                                  重试失败项（{failedCount}）
                                </Button>
                              </Group>
                            </Group>
                          </Alert>

                          <Collapse
                            expanded={
                              showFailures && copyTask.failures.length > 0
                            }
                            keepMounted={false}
                          >
                            <Box pt="xs">
                              <ScrollArea.Autosize
                                mah={160}
                                scrollbarSize={6}
                                bd="1px solid var(--mantine-color-red-light-color)"
                                bdrs="sm"
                                bg="var(--mantine-color-red-light)"
                              >
                                {copyTask.failures.map((failure, index) => (
                                  <Stack
                                    key={`${failure.path}-${failure.to}`}
                                    gap={2}
                                    p="xs"
                                    style={
                                      index > 0
                                        ? {
                                            borderTop:
                                              '1px solid var(--mantine-color-default-border)',
                                          }
                                        : undefined
                                    }
                                  >
                                    <Text
                                      fz="xs"
                                      ff="monospace"
                                      truncate
                                      title={failure.path}
                                    >
                                      {failure.path}
                                    </Text>
                                    <Text
                                      fz="xs"
                                      c="red"
                                      truncate
                                      title={failure.reason}
                                    >
                                      {failure.reason}
                                    </Text>
                                  </Stack>
                                ))}
                              </ScrollArea.Autosize>
                            </Box>
                          </Collapse>
                        </Box>
                      ) : null}
                    </Collapse>

                    <Collapse
                      expanded={Boolean(copyError)}
                      keepMounted={false}
                      transitionDuration={180}
                    >
                      {copyError ? (
                        <Box pt="sm">
                          <Alert
                            color="red"
                            variant="light"
                            py="xs"
                            icon={
                              <TriangleAlert size={14} strokeWidth={1.75} />
                            }
                          >
                            <Group gap="xs" wrap="wrap">
                              <Text fz="xs">复制失败：{copyError}</Text>
                              <Button
                                type="button"
                                variant="light"
                                color="red"
                                size="compact-xs"
                                disabled={copyBusy}
                                onClick={handleErrorRetry}
                              >
                                重试
                              </Button>
                            </Group>
                          </Alert>
                        </Box>
                      ) : null}
                    </Collapse>
                  </>
                ) : (
                  <Stack gap="xs">
                    <Group justify="space-between" gap="sm">
                      <Group gap="xs">
                        {copyRunning ? <Loader size={14} /> : null}
                        <Text fz="sm" fw={500}>
                          {copyPaused ? '复制已暂停' : '正在复制到本地…'}
                        </Text>
                      </Group>
                      <Text className="tabular" fz="sm" fw={700}>
                        {copyPercent}%
                      </Text>
                    </Group>

                    <Progress
                      value={copyPercent}
                      size="sm"
                      color={
                        copyNetworkPaused
                          ? 'red'
                          : copyPaused
                            ? 'yellow'
                            : undefined
                      }
                      animated={copyRunning}
                    />

                    {copyNetworkPaused ? (
                      <Alert
                        color="red"
                        variant="light"
                        py="xs"
                        icon={<TriangleAlert size={14} strokeWidth={1.75} />}
                      >
                        <Text fz="xs">
                          <Text span fw={600}>
                            网络中断，复制已暂停：
                          </Text>{' '}
                          {networkHintFor(category)}
                          ；连接恢复后点「继续」即可接着复制，已复制的图片不会丢失
                        </Text>
                      </Alert>
                    ) : null}

                    <Group justify="space-between" gap="sm" className="tabular">
                      <Text fz="sm" c="dimmed">
                        已复制 {copyDone}/
                        {copyTask?.progress.total ??
                          preview?.total ??
                          pickedCount}{' '}
                        张
                        {copyTask && copyTask.progress.bytesPerSecond > 0
                          ? ` · ${formatTransferSpeed(copyTask.progress.bytesPerSecond)}`
                          : ''}
                      </Text>
                      <Group gap="xs">
                        {copyPaused ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="light"
                            disabled={copyBusy}
                            leftSection={<Play size={13} strokeWidth={1.75} />}
                            onClick={() => void handleResume()}
                          >
                            继续
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            size="xs"
                            variant="light"
                            disabled={copyBusy}
                            leftSection={<Pause size={13} strokeWidth={1.75} />}
                            onClick={() => void handlePause()}
                          >
                            暂停
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="xs"
                          variant="light"
                          color="red"
                          disabled={copyBusy}
                          leftSection={<Square size={13} strokeWidth={1.75} />}
                          onClick={() => void handleCancel()}
                        >
                          取消
                        </Button>
                      </Group>
                    </Group>
                  </Stack>
                )}
              </Box>
            </Paper>
          </Box>
        )}
      </Transition>

      <ConfirmModal
        opened={confirmOverwrite}
        onClose={closeConfirmOverwrite}
        onConfirm={() => {
          closeConfirmOverwrite()
          void handleStart()
        }}
        title="确认覆盖已有文件？"
        description={`目标目录里已经存在 ${preview?.conflicts ?? 0} 个同名文件，继续复制会直接覆盖它们，无法撤销。`}
        confirmLabel="确认覆盖"
        confirmColor="red"
      />
    </>
  )
}
