import { useEffect } from 'react'
import { ExternalLink, Info, TriangleAlert } from 'lucide-react'
import {
  Alert,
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
import {
  formatClockTime,
  formatFileSize,
  formatTransferSpeed,
} from '@/utils/common'
import {
  selectPreferences,
  useSettingsStore,
} from '@/features/settings/settingsStore'
import { useUpdateStore } from './updateStore'

/**
 * 设置页「更新」分区。
 *
 * 与其余设置分区统一采用标准 SettingsRow 结构：
 * 第一行承载版本信息、轻量状态文案与更新操作（按需在下方展开进度与提示），
 * 第二行承载自动更新开关。安装版提供下载与重启安装（安装前二次确认）；
 * 免安装版只给下载页面入口，两种情况都不会绕过运行中任务的保护。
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

  const version = state?.currentVersion ? `v${state.currentVersion}` : 'v…'
  const installModeLabel = installed ? '安装版' : portable ? '免安装版' : null
  const versionLabel = installModeLabel
    ? `${version} · ${installModeLabel}`
    : version

  const statusText = (() => {
    switch (phase) {
      case 'idle':
      case 'checking':
        return null
      case 'up-to-date':
        return state?.lastCheckedAt
          ? `已是最新 · ${formatClockTime(state.lastCheckedAt)}`
          : '已是最新'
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
          ? `v${state.availableVersion} 已就绪`
          : '更新已就绪'
      case 'installing':
        return '正在安装…'
      case 'disabled':
        return state?.message || '当前版本不支持自动更新'
      case 'error':
        return '更新失败'
    }
  })()

  const statusColor =
    phase === 'available' || phase === 'downloaded'
      ? 'green'
      : phase === 'error'
        ? 'red'
        : 'dimmed'

  const showManualEntry =
    phase === 'error' ||
    (portable && (phase === 'available' || phase === 'downloaded'))

  const showTaskBlocked =
    Boolean(state?.blockedByTasks && state.blockedReason) &&
    (phase === 'available' || phase === 'downloading' || phase === 'downloaded')

  const canRetryDownload =
    installed && phase === 'error' && Boolean(state?.availableVersion)

  /** 仅在尚未确认新版本且允许检查时展示「检查更新」，进入更新链路或不可用时隐藏避免噪音 */
  const showCheckButton =
    phase === 'idle' ||
    phase === 'checking' ||
    phase === 'up-to-date' ||
    (phase === 'error' && !state?.availableVersion)

  const showDownloadButton = installed && phase === 'available'
  const showInstallButton = installed && phase === 'downloaded'
  const hasActionButtons =
    showCheckButton ||
    showDownloadButton ||
    canRetryDownload ||
    showInstallButton ||
    showManualEntry

  return (
    <>
      <SettingsGroup id="update" title="更新">
        <Box aria-live="polite">
          <SettingsRow
            label={versionLabel}
            help="安装版基于 blockmap 支持增量下载（失败时自动回退全量）与重启安装；免安装版仅检查新版本，需手动下载全量压缩包覆盖原目录。"
          >
            <Group gap="sm" wrap="wrap" justify="flex-end">
              {statusText ? (
                <Group gap={6} wrap="nowrap">
                  {phase === 'downloading' || phase === 'installing' ? (
                    <Loader size={12} />
                  ) : null}
                  <Text
                    fz="xs"
                    c={statusColor}
                    fw={
                      phase === 'available' || phase === 'downloaded'
                        ? 500
                        : undefined
                    }
                    className="tabular"
                  >
                    {statusText}
                  </Text>
                </Group>
              ) : null}

              {hasActionButtons ? (
                <Group gap="xs" wrap="wrap">
                  {showCheckButton ? (
                    <Button
                      type="button"
                      variant="light"
                      color="gray"
                      size="xs"
                      loading={phase === 'checking'}
                      onClick={runCheck}
                    >
                      检查更新
                    </Button>
                  ) : null}

                  {showDownloadButton ? (
                    <Button type="button" size="xs" onClick={runDownload}>
                      下载更新
                    </Button>
                  ) : null}

                  {canRetryDownload ? (
                    <Button type="button" size="xs" onClick={runDownload}>
                      重试下载
                    </Button>
                  ) : null}

                  {showInstallButton ? (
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
                      rightSection={
                        <ExternalLink size={13} strokeWidth={1.75} />
                      }
                      onClick={() => void runOpenPage()}
                    >
                      打开下载页面
                    </Button>
                  ) : null}
                </Group>
              ) : null}
            </Group>
          </SettingsRow>

          <Collapse
            expanded={phase === 'downloading'}
            keepMounted={false}
            transitionDuration={180}
          >
            <Stack gap={4} px="md" pb="sm">
              <Progress value={state?.percent ?? 0} size="sm" animated />
              <Text fz="xs" c="dimmed" className="tabular">
                {state?.percent ?? 0}% ·{' '}
                {formatFileSize(state?.transferred ?? 0)} /{' '}
                {formatFileSize(state?.total ?? 0)} ·{' '}
                {formatTransferSpeed(state?.bytesPerSecond ?? 0)}
              </Text>
            </Stack>
          </Collapse>

          <Collapse
            expanded={portable && phase === 'available'}
            keepMounted={false}
            transitionDuration={180}
          >
            <Box px="md" pb="sm">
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
              <Box px="md" pb="sm">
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
              <Box px="md" pb="sm">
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

        <SettingsRow
          label="自动更新"
          help="启动时自动检查并在后台下载新版本，下载完成后提示重启安装（免安装版仅自动检查）。"
        >
          <Switch
            checked={preferences.updateAutoCheckEnabled}
            aria-label="自动更新"
            onChange={(event) =>
              patch({ updateAutoCheckEnabled: event.currentTarget.checked })
            }
          />
        </SettingsRow>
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
