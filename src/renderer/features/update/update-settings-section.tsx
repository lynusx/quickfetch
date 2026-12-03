import { useEffect } from 'react'
import { ExternalLink, Info, TriangleAlert } from 'lucide-react'
import {
  Alert,
  Badge,
  Box,
  Button,
  Code,
  Collapse,
  Group,
  Loader,
  Progress,
  Stack,
  Switch,
  Text,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'

import type { AppPreferences, UpdatePhase } from '@shared/ipc'
import { ConfirmModal } from '@/components/confirm-modal'
import { SettingsGroup } from '@/features/settings/components/settings-group'
import { SettingsRow } from '@/features/settings/components/settings-row'
import { useToast } from '@/hooks/useToast'
import { formatClockTime, formatFileSize } from '@/utils/common'
import {
  selectPreferences,
  useSettingsStore,
} from '@/features/settings/settingsStore'
import { useUpdateStore } from './updateStore'

const PHASE_LABEL: Record<UpdatePhase, string> = {
  idle: '未检查',
  checking: '检查中',
  'up-to-date': '已是最新',
  available: '有新版本',
  downloading: '下载中',
  downloaded: '待安装',
  installing: '安装中',
  error: '失败',
  disabled: '不可用',
}

const PHASE_COLOR: Record<
  UpdatePhase,
  'green' | 'blue' | 'yellow' | 'red' | 'gray'
> = {
  idle: 'gray',
  checking: 'blue',
  'up-to-date': 'green',
  available: 'green',
  downloading: 'blue',
  downloaded: 'green',
  installing: 'blue',
  error: 'red',
  disabled: 'gray',
}

/**
 * 设置页「更新」分区。
 *
 * 安装版提供下载与重启安装（安装前二次确认）；免安装版只给下载页面入口，
 * 两种情况都不会绕过运行中任务的保护。
 */
export const UpdateSettingsSection = () => {
  const preferences = useSettingsStore(selectPreferences)
  const savePreferences = useSettingsStore((store) => store.savePreferences)
  const state = useUpdateStore((store) => store.state)
  const actionError = useUpdateStore((store) => store.actionError)
  const check = useUpdateStore((store) => store.check)
  const download = useUpdateStore((store) => store.download)
  const install = useUpdateStore((store) => store.install)
  const openReleasePage = useUpdateStore((store) => store.openReleasePage)
  const clearActionError = useUpdateStore((store) => store.clearActionError)
  const { showToast } = useToast()
  const [
    confirmInstall,
    { open: openConfirmInstall, close: closeConfirmInstall },
  ] = useDisclosure(false)

  const phase: UpdatePhase = state?.phase ?? 'idle'
  const busy =
    phase === 'checking' || phase === 'downloading' || phase === 'installing'
  const installed = state?.installMode === 'installed'
  const portable = state?.installMode === 'portable'

  useEffect(() => {
    if (!actionError) return

    showToast('更新操作失败', actionError, 'error')
    clearActionError()
  }, [actionError, showToast, clearActionError])

  const patch = (next: Partial<AppPreferences>) => {
    void savePreferences(next)
  }

  const runCheck = () => {
    void check()
  }

  const runDownload = () => {
    void download()
  }

  const runInstall = () => {
    closeConfirmInstall()
    void install()
  }

  const runOpenPage = async () => {
    const error = await openReleasePage()

    if (error) showToast('无法打开下载页面', error, 'error')
  }

  const footerSummary = (() => {
    switch (phase) {
      case 'checking':
        return '正在检查新版本…'
      case 'up-to-date':
        return '当前已是最新版本'
      case 'available':
        return state?.availableVersion
          ? `可更新至 v${state.availableVersion}`
          : '可下载新版本'
      case 'downloading':
        return state?.availableVersion
          ? `正在下载 v${state.availableVersion}…`
          : '正在下载更新…'
      case 'downloaded':
        return state?.availableVersion
          ? `v${state.availableVersion} 已下载，重启后生效`
          : '更新已下载，重启后生效'
      case 'installing':
        return '正在退出并安装更新…'
      case 'disabled':
        return state?.message || '当前版本不支持自动更新'
      case 'error':
        return '检查或下载更新失败'
      default:
        return '尚未检查更新'
    }
  })()

  const showManualEntry =
    phase === 'error' ||
    (portable && (phase === 'available' || phase === 'downloaded'))

  const showTaskBlocked =
    Boolean(state?.blockedByTasks && state.blockedReason) &&
    (phase === 'available' || phase === 'downloading' || phase === 'downloaded')

  const canRetryDownload =
    installed && phase === 'error' && Boolean(state?.availableVersion)

  return (
    <>
      <SettingsGroup id="update" title="更新">
        <SettingsRow
          label="当前版本"
          description={`v${state?.currentVersion ?? '…'} · ${
            installed
              ? '安装版，可自动更新'
              : portable
                ? '免安装版，需手动替换'
                : '正在识别安装方式'
          }`}
        >
          <Badge color={PHASE_COLOR[phase]} variant="light" size="sm">
            {PHASE_LABEL[phase]}
          </Badge>
        </SettingsRow>

        <SettingsRow label="自动检查更新">
          <Switch
            checked={preferences.updateAutoCheckEnabled}
            aria-label="自动检查更新"
            onChange={(event) =>
              patch({ updateAutoCheckEnabled: event.currentTarget.checked })
            }
          />
        </SettingsRow>

        <Box px="md" py="sm" aria-live="polite">
          <Group justify="space-between" gap="sm" wrap="wrap">
            <Stack gap={2} miw={0}>
              <Group gap="xs" miw={0}>
                {phase === 'downloading' || phase === 'installing' ? (
                  <Loader size={14} />
                ) : null}
                <Text
                  fz="sm"
                  c={
                    phase === 'idle' || phase === 'up-to-date'
                      ? 'dimmed'
                      : undefined
                  }
                  fw={
                    phase === 'available' || phase === 'downloaded'
                      ? 500
                      : undefined
                  }
                >
                  {footerSummary}
                </Text>
              </Group>
              {state?.lastCheckedAt ? (
                <Text fz="xs" c="dimmed" className="tabular">
                  上次检查：{formatClockTime(state.lastCheckedAt)}
                </Text>
              ) : null}
            </Stack>

            <Group gap="xs" wrap="wrap">
              <Button
                type="button"
                variant="light"
                color="gray"
                size="xs"
                loading={phase === 'checking'}
                disabled={
                  (busy && phase !== 'checking') ||
                  phase === 'downloaded' ||
                  phase === 'disabled'
                }
                onClick={runCheck}
              >
                检查更新
              </Button>

              {installed && phase === 'available' ? (
                <Button type="button" size="xs" onClick={runDownload}>
                  下载更新
                </Button>
              ) : null}

              {canRetryDownload ? (
                <Button type="button" size="xs" onClick={runDownload}>
                  重试下载
                </Button>
              ) : null}

              {installed && phase === 'downloaded' ? (
                <Button
                  type="button"
                  size="xs"
                  disabled={!state?.canInstall}
                  onClick={openConfirmInstall}
                >
                  立即重启安装
                </Button>
              ) : null}

              {showManualEntry ? (
                <Button
                  type="button"
                  variant="light"
                  color="gray"
                  size="xs"
                  rightSection={<ExternalLink size={13} strokeWidth={1.75} />}
                  onClick={() => void runOpenPage()}
                >
                  打开下载页面
                </Button>
              ) : null}
            </Group>
          </Group>

          <Collapse
            expanded={phase === 'downloading'}
            keepMounted={false}
            transitionDuration={180}
          >
            <Stack gap={4} pt="sm">
              <Progress value={state?.percent ?? 0} size="sm" animated />
              <Text fz="xs" c="dimmed" className="tabular">
                {state?.percent ?? 0}% ·{' '}
                {formatFileSize(state?.transferred ?? 0)} /{' '}
                {formatFileSize(state?.total ?? 0)} ·{' '}
                {formatFileSize(state?.bytesPerSecond ?? 0)}/s
              </Text>
            </Stack>
          </Collapse>

          <Collapse
            expanded={portable && phase === 'available'}
            keepMounted={false}
            transitionDuration={180}
          >
            <Box pt="sm">
              <Alert
                color="yellow"
                variant="light"
                py="xs"
                icon={<Info size={14} strokeWidth={1.75} />}
              >
                <Text fz="xs">
                  当前为免安装版，无法自动安装。请下载
                  zip，关闭应用后覆盖原目录； 数据保存在{' '}
                  <Code fz="xs">%APPDATA%\QuickFetch</Code>，不会丢失。
                </Text>
              </Alert>
            </Box>
          </Collapse>

          <Collapse
            expanded={Boolean(showTaskBlocked && state?.blockedReason)}
            keepMounted={false}
            transitionDuration={180}
          >
            {state?.blockedReason ? (
              <Box pt="sm">
                <Alert
                  color="yellow"
                  variant="light"
                  py="xs"
                  icon={<TriangleAlert size={14} strokeWidth={1.75} />}
                >
                  <Text fz="xs">{state.blockedReason}</Text>
                </Alert>
              </Box>
            ) : null}
          </Collapse>

          <Collapse
            expanded={Boolean(phase === 'error' && state?.error)}
            keepMounted={false}
            transitionDuration={180}
          >
            {state?.error ? (
              <Box pt="sm">
                <Alert
                  color="red"
                  variant="light"
                  py="xs"
                  role="alert"
                  icon={<TriangleAlert size={14} strokeWidth={1.75} />}
                >
                  <Text fz="xs">{state.error}</Text>
                </Alert>
              </Box>
            ) : null}
          </Collapse>
        </Box>
      </SettingsGroup>

      <ConfirmModal
        opened={confirmInstall}
        onClose={closeConfirmInstall}
        onConfirm={runInstall}
        title="立即重启并安装更新？"
        description={`应用将关闭并安装 v${state?.availableVersion ?? ''}；当前未导出的 Excel 解析结果会丢失，扫描历史与设置不受影响。`}
        confirmLabel="确认重启安装"
      />
    </>
  )
}
