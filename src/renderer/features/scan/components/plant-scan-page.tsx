import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, Info, Play, Search, TriangleAlert } from 'lucide-react'
import {
  Alert,
  Badge,
  Box,
  Button,
  Collapse,
  Divider,
  Group,
  Stack,
  Text,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'

import { PageShell } from '@/components/page-shell/page-shell'
import { Panel, PanelBody, PanelHeader } from '@/components/panel'
import { SummaryHoverCard } from '@/components/summary-hover-card'
import { StickyCopyBar } from '@/features/copy'
import { HistoryPanel } from '@/features/history'
import { useSettingsStore } from '@/features/settings'
import { useToast } from '@/hooks/useToast'
import type { ScanCategory, ScanHistoryItem } from '@shared/ipc'
import { networkHintFor } from '@shared/networkHint'
import { SCAN_CATEGORY_LABEL } from '@shared/scanCategories'

import { useScanSession } from '../hooks/useScanSession'
import { scanScopeOf, useScanScopeView } from '../scanScope'
import PlantFilterPanel from './plant-filter-panel'
import { ScanEntryRootBar, ScanEntrySetupCard } from './scan-entry-root-bar'
import { ScanStatusBadge } from './scan-status-badge'
import { ScanTaskPanel } from './scan-task-panel'
import classes from '../scan.module.css'

const networkResumeHint = (category: ScanCategory): string =>
  `${networkHintFor(category)}；点「继续」即可接着扫，已扫到的结果不会丢`

interface PlantScanPageProps {
  category: ScanCategory
}

const PlantScanPage = ({ category }: PlantScanPageProps) => {
  const { showToast } = useToast()
  const settings = useSettingsStore((state) => state.settings)
  const load = useSettingsStore((state) => state.load)

  const scope = scanScopeOf(category)
  const {
    configured,
    hasMachines,
    ready,
    missing,
    filterSignature,
    params,
    summarySegments,
    summaryItems,
  } = useScanScopeView(category, settings)

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    scope.reconcile(settings)
  }, [scope, settings])

  const getSignature = useCallback(
    () => scope.project(useSettingsStore.getState().settings).filterSignature,
    [scope],
  )

  const {
    task,
    creating,
    acting,
    busy,
    copyLocked,
    other,
    otherLabel,
    error,
    start,
    pause,
    resume,
    cancel,
    restoreHistory,
    clearResult,
  } = useScanSession({
    category,
    showToast,
    getParams: () => params,
    filterSignature,
    getSignature,
  })

  const taskId = task?.id ?? null
  const [prevTaskId, setPrevTaskId] = useState<string | null>(taskId)
  const [
    scopeExpanded,
    { open: openScope, close: closeScope, toggle: toggleScope },
  ] = useDisclosure(taskId === null)

  if (taskId !== prevTaskId) {
    setPrevTaskId(taskId)
    if (taskId === null) openScope()
    else closeScope()
  }

  const locked = busy || copyLocked
  const lockReason = busy
    ? '扫描进行中，请先等待或取消当前扫描'
    : copyLocked
      ? '复制进行中，请先等待或取消当前复制'
      : null

  const handleRestore = async (item: ScanHistoryItem) => {
    if (locked) return
    closeScope()
    await restoreHistory(item)
  }

  const canStart = ready && !locked && !creating && !other
  const startDisabledReason =
    lockReason ??
    (other && otherLabel
      ? otherLabel
      : !configured
        ? '请先配置入口目录'
        : !ready && missing.length
          ? `请先选择：${missing.join('、')}`
          : null)

  const needsSetup = !configured || !hasMachines
  const showSetupCard = needsSetup && !task
  const isScopeExpanded = scopeExpanded || !task

  return (
    <PageShell
      title={SCAN_CATEGORY_LABEL[category]}
      badge={task ? <ScanStatusBadge status={task.status} /> : null}
      fillViewport={showSetupCard}
      footer={
        !showSetupCard ? (
          <StickyCopyBar
            category={category}
            visible={Boolean(task && task.totalImages > 0)}
            showToast={showToast}
          />
        ) : null
      }
      actions={
        <>
          {!showSetupCard ? (
            <ScanEntryRootBar
              category={category}
              disabled={locked || creating}
              disabledReason={lockReason}
            />
          ) : null}
          <HistoryPanel
            category={category}
            onRestore={handleRestore}
            showToast={showToast}
            activeId={task?.id ?? null}
            activeStatus={task?.status ?? null}
            disabledReason={lockReason}
          />
        </>
      }
    >
      {showSetupCard ? (
        <Box
          key="setup"
          className="app-panel-enter"
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <ScanEntrySetupCard
            category={category}
            noMachines={configured && !hasMachines}
          />
        </Box>
      ) : (
        <Stack key="workspace" gap="md" className="app-panel-enter">
          <Panel>
            <PanelHeader
              icon={<Search size={14} strokeWidth={1.75} />}
              title={
                isScopeExpanded ? (
                  '扫描范围'
                ) : (
                  <SummaryHoverCard items={summaryItems}>
                    <Text fz="sm" fw={500} truncate className="tabular">
                      {summarySegments.join(' · ')}
                    </Text>
                  </SummaryHoverCard>
                )
              }
              pb={!isScopeExpanded ? 'md' : undefined}
              actions={
                <>
                  {isScopeExpanded && locked ? (
                    <Badge color="blue" variant="light">
                      {busy ? '扫描中 · 仅查看' : '复制中 · 仅查看'}
                    </Badge>
                  ) : null}
                  {task ? (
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
                          data-expanded={isScopeExpanded ? 'true' : undefined}
                        />
                      }
                      onClick={toggleScope}
                    >
                      {isScopeExpanded
                        ? '收起'
                        : locked
                          ? '查看范围'
                          : '修改范围'}
                    </Button>
                  ) : null}
                </>
              }
            />
            <Collapse expanded={isScopeExpanded}>
              <PanelBody>
                <Stack gap="md">
                  <Box>
                    <Stack
                      gap="md"
                      className={classes.scopeMatrix}
                      data-readonly={locked ? 'true' : undefined}
                      aria-disabled={locked || undefined}
                      inert={locked}
                    >
                      <PlantFilterPanel category={category} />
                    </Stack>

                    <Collapse
                      expanded={Boolean(
                        !task && ((other && otherLabel) || error),
                      )}
                      keepMounted={false}
                      transitionDuration={180}
                    >
                      <Stack gap="xs" pt="md">
                        {!task && other && otherLabel ? (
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

                        {!task && error ? (
                          <Alert
                            color="red"
                            variant="light"
                            py="xs"
                            icon={
                              <TriangleAlert size={14} strokeWidth={1.75} />
                            }
                          >
                            <Text fz="xs">
                              <Text span fw={600}>
                                启动扫描失败：
                              </Text>{' '}
                              {error}
                            </Text>
                          </Alert>
                        ) : null}
                      </Stack>
                    </Collapse>
                  </Box>

                  {!task && !locked ? (
                    <>
                      <Divider />
                      <Group justify="space-between" gap="sm" wrap="wrap">
                        {!configured ? (
                          <Text fz="sm" c="dimmed">
                            请先配置入口目录
                          </Text>
                        ) : !ready && missing.length ? (
                          <Text fz="sm" c="dimmed">
                            请先选择：{missing.join('、')}
                          </Text>
                        ) : (
                          <Box />
                        )}
                        <Button
                          type="button"
                          disabled={!canStart}
                          loading={creating}
                          leftSection={<Play size={14} strokeWidth={1.75} />}
                          onClick={() => void start()}
                        >
                          开始扫描
                        </Button>
                      </Group>
                    </>
                  ) : null}
                </Stack>
              </PanelBody>
            </Collapse>
          </Panel>

          {task ? (
            <Box key={task.id} className="app-panel-enter">
              <ScanTaskPanel
                category={category}
                task={task}
                creating={creating}
                acting={acting}
                busy={busy}
                canStart={canStart}
                startDisabledReason={startDisabledReason}
                error={error}
                other={other}
                otherLabel={otherLabel}
                networkHint={networkResumeHint(category)}
                onStart={() => void start()}
                onPause={() => void pause()}
                onResume={() => void resume()}
                onCancel={() => void cancel()}
                onClear={clearResult}
              />
            </Box>
          ) : null}
        </Stack>
      )}
    </PageShell>
  )
}

export default PlantScanPage
