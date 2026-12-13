import { useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  FolderOpen,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import {
  Alert,
  Box,
  Button,
  Center,
  Code,
  Collapse,
  EmptyState,
  Group,
  ScrollArea,
  Stack,
  Text,
  TextInput,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'

import { ConfirmModal } from '@/components/confirm-modal'
import { TopbarPill } from '@/components/topbar-pill'
import { useToast } from '@/hooks/useToast'
import {
  selectCategoryConfig,
  selectCategoryError,
  selectCategorySaving,
  useSettingsStore,
} from '@/features/settings/settingsStore'
import type { EntrySetupResult, ScanCategory, SkippedLink } from '@shared/ipc'
import { SCAN_CATEGORY_LABEL } from '@shared/scanCategories'
import {
  formatEntryRefreshToast,
  guardCategoryAction,
} from '../networkGuardStore'
import { scanStoreOf } from '../stores/scanStore'
import classes from '../scan.module.css'

const ENTRY_ROOT_LABEL = '入口目录'

interface CategoryBarConfig {
  placeholder: string
  pickTitle: string
  hint: string
}

const CATEGORY_CONFIG: Record<ScanCategory, CategoryBarConfig> = {
  lxt: {
    placeholder: 'D:\\快捷方式\\力禧特',
    pickTitle: '选择力禧特快捷方式入口目录',
    hint: '每个含 .lnk 的子目录识别为一个厂区，机台地址来自快捷方式目标。',
  },
  pl: {
    placeholder: 'D:\\快捷方式\\利珀',
    pickTitle: '选择利珀快捷方式入口目录',
    hint: '每个含 .lnk 的子目录识别为一个厂区，机台地址来自快捷方式目标。',
  },
  aoi: {
    placeholder: 'D:\\快捷方式\\森标-在线AOI',
    pickTitle: '选择森标 AOI 快捷方式入口目录',
    hint: '每个含 .lnk 的子目录识别为一个厂区，机台地址来自快捷方式目标。',
  },
  el: {
    placeholder: '\\\\10.108.164.2\\qj-dc-el\\DC',
    pickTitle: '选择 EL 入口目录',
    hint: '目录层级需为 <机台>/EL/<日期>/<班次>/<时段>/<类型>。',
  },
}

const SETUP_EMPTY_STATE_VARS = () => ({
  root: { '--empty-state-indicator-size': '2rem' },
})

interface EntryRootMutationOptions {
  onChanged?: () => void
  onPicked?: (path: string) => void
  /** 工作区态无行内 Alert，失败时改走全局错误 Toast 并清理 store 报错 */
  toastErrors?: boolean
}

const useEntryRootMutations = (
  category: ScanCategory,
  options: EntryRootMutationOptions = {},
) => {
  const { onChanged, onPicked, toastErrors = false } = options
  const { showToast } = useToast()

  const entryRoot = useSettingsStore(
    (state) => selectCategoryConfig(category)(state).entryRoot,
  )
  const saving = useSettingsStore(selectCategorySaving(category))
  const setupEntry = useSettingsStore((state) => state.setupEntry)
  const refreshEntry = useSettingsStore((state) => state.refreshEntry)
  const clearEntry = useSettingsStore((state) => state.clearEntry)
  const clearError = useSettingsStore((state) => state.clearError)

  const flushStoreError = (title: string) => {
    if (!toastErrors) return
    const latestError = selectCategoryError(category)(
      useSettingsStore.getState(),
    )
    if (latestError) {
      showToast(title, latestError, 'error')
      clearError(category)
    }
  }

  const announce = (result: EntrySetupResult | null, path?: string) => {
    if (!result) return

    const toast = formatEntryRefreshToast(category, result, {
      changedPath: path,
      fallbackPath: entryRoot,
    })
    showToast(toast.title, toast.message, 'info')
    onChanged?.()
  }

  const runRefresh = async (): Promise<void> => {
    if (!(await guardCategoryAction(category, 'refresh-entry'))) return
    const result = await refreshEntry(category)
    if (!result) {
      flushStoreError('刷新识别失败')
      return
    }
    announce(result)
  }

  const pickRoot = async () => {
    if (!(await guardCategoryAction(category, 'setup-entry'))) return
    const config = CATEGORY_CONFIG[category]
    const picked = await window.electronAPI.pickDirectory({
      title: config.pickTitle,
      defaultPath: entryRoot ?? undefined,
    })
    if (!picked) return

    onPicked?.(picked.path)
    const result = await setupEntry(category, picked.path)
    if (!result) {
      flushStoreError('更换入口目录失败')
      return
    }
    announce(result, picked.path)
  }

  const runClear = async (): Promise<boolean> => {
    const ok = await clearEntry(category)
    if (!ok) {
      flushStoreError('清空入口目录失败')
      return false
    }

    scanStoreOf(category).getState().setTask(null)
    scanStoreOf(category).getState().setError(null)
    showToast(
      '已清空入口目录',
      `${SCAN_CATEGORY_LABEL[category]} 已回到未配置状态`,
      'info',
    )
    onChanged?.()
    return true
  }

  return {
    entryRoot,
    saving,
    setupEntry,
    clearError,
    flushStoreError,
    announce,
    pickRoot,
    runRefresh,
    runClear,
  }
}

const useEntryRootSetup = (
  category: ScanCategory,
  options: { onChanged?: () => void } = {},
) => {
  const categoryConfig = useSettingsStore(selectCategoryConfig(category))
  const error = useSettingsStore(selectCategoryError(category))
  const entryRoot = categoryConfig.entryRoot
  const skipped: SkippedLink[] = category === 'el' ? [] : categoryConfig.skipped

  const [draft, setDraft] = useState(entryRoot ?? '')
  const [prevEntryRoot, setPrevEntryRoot] = useState(entryRoot)

  if (entryRoot !== prevEntryRoot) {
    setPrevEntryRoot(entryRoot)
    setDraft(entryRoot ?? '')
  }

  const {
    saving,
    setupEntry,
    clearError,
    flushStoreError,
    announce,
    pickRoot,
    runRefresh,
    runClear,
  } = useEntryRootMutations(category, {
    onChanged: options.onChanged,
    onPicked: setDraft,
  })

  const updateDraft = (value: string) => {
    setDraft(value)
    if (error) clearError(category)
  }

  const commitDraft = async (): Promise<'saved' | 'cleared' | 'noop'> => {
    const trimmed = draft.trim()
    if (!trimmed) {
      if (error) clearError(category)
      if (!entryRoot) return 'noop'
      return (await runClear()) ? 'cleared' : 'noop'
    }
    if (trimmed === (entryRoot ?? '')) return 'noop'
    if (!(await guardCategoryAction(category, 'setup-entry'))) return 'noop'
    const result = await setupEntry(category, trimmed)
    if (!result) {
      flushStoreError('保存入口目录失败')
      return 'noop'
    }
    announce(result, trimmed)
    return 'saved'
  }

  return {
    config: CATEGORY_CONFIG[category],
    entryRoot,
    skipped,
    saving,
    error,
    draft,
    updateDraft,
    pickRoot,
    commitDraft,
    runRefresh,
  }
}

interface ScanEntryRootBarProps {
  category: ScanCategory
  disabled?: boolean
  disabledReason?: string | null
  onChanged?: () => void
}

/**
 * 扫描页一体化顶栏中段的入口目录胶囊（点击直接唤起目录选择，已配置时附带刷新/清空分段菜单）。
 */
export const ScanEntryRootBar = ({
  category,
  disabled = false,
  disabledReason,
  onChanged,
}: ScanEntryRootBarProps) => {
  const { entryRoot, saving, pickRoot, runRefresh, runClear } =
    useEntryRootMutations(category, { onChanged, toastErrors: true })

  const [confirmClear, { open: openConfirmClear, close: closeConfirmClear }] =
    useDisclosure(false)

  const configured = Boolean(entryRoot)
  const displayPath = configured && entryRoot ? entryRoot : '选择入口目录…'

  return (
    <>
      <TopbarPill
        icon={<FolderOpen size={14} strokeWidth={1.75} />}
        label={displayPath}
        fullText={configured && entryRoot ? entryRoot : undefined}
        actionHint={configured ? '点击更换入口目录' : '点击选择入口目录'}
        monospace={configured}
        loading={saving}
        loadingHint="正在识别入口目录…"
        disabled={disabled}
        disabledReason={disabledReason}
        onClick={() => void pickRoot()}
        menu={
          configured
            ? {
                ariaLabel: '入口目录操作',
                tooltip: '更多操作',
                items: [
                  {
                    key: 'refresh',
                    label: '刷新识别',
                    icon: <RefreshCw size={14} strokeWidth={1.75} />,
                    onClick: () => void runRefresh(),
                  },
                  {
                    key: 'clear',
                    label: '清空入口目录',
                    icon: <Trash2 size={14} strokeWidth={1.75} />,
                    color: 'red',
                    onClick: openConfirmClear,
                  },
                ],
              }
            : undefined
        }
      />

      {configured ? (
        <ConfirmModal
          opened={confirmClear}
          onClose={closeConfirmClear}
          onConfirm={() => {
            closeConfirmClear()
            void runClear()
          }}
          title="清空入口目录？"
          description={`将清空${SCAN_CATEGORY_LABEL[category]}的入口目录配置与机台共享探测缓存，并回到初始配置状态。`}
          confirmLabel="确认清空"
          confirmColor="red"
        />
      ) : null}
    </>
  )
}

interface ScanEntrySetupCardProps {
  category: ScanCategory
  /** 已配置目录但识别出 0 台可用机台 */
  noMachines?: boolean
  onChanged?: () => void
}

/**
 * 未配置入口目录或识别出 0 台机台时的居中单卡引导态。
 */
export const ScanEntrySetupCard = ({
  category,
  noMachines = false,
  onChanged,
}: ScanEntrySetupCardProps) => {
  const {
    config,
    entryRoot,
    skipped,
    saving,
    error,
    draft,
    updateDraft,
    pickRoot,
    commitDraft,
    runRefresh,
  } = useEntryRootSetup(category, { onChanged })

  const [skippedOpen, { toggle: toggleSkipped }] = useDisclosure(true)

  const hasDraftChange =
    draft.trim().length > 0 && draft.trim() !== (entryRoot ?? '')

  const title = noMachines
    ? `${SCAN_CATEGORY_LABEL[category]}入口里没有可用机台`
    : `配置${SCAN_CATEGORY_LABEL[category]}${ENTRY_ROOT_LABEL}`

  const description = noMachines
    ? category === 'el'
      ? '入口目录下未识别到机台子目录，请确认路径正确后重试。'
      : '请确认入口目录内包含指向网络路径（\\\\主机）的 .lnk 快捷方式，本地路径会被跳过。'
    : undefined

  return (
    <Center className={classes.setupStage}>
      <Stack align="center" gap="md" w="100%" maw={600}>
        <EmptyState
          size="md"
          variant="light"
          color={noMachines ? 'yellow' : undefined}
          classNames={{ indicator: classes.setupIndicator }}
          vars={SETUP_EMPTY_STATE_VARS}
          icon={
            noMachines ? (
              <TriangleAlert strokeWidth={1.5} />
            ) : (
              <FolderOpen strokeWidth={1.5} />
            )
          }
          title={title}
          description={description}
        />

        <Stack gap="sm" w="100%">
          <Box>
            <Group gap="xs" wrap="nowrap" miw={0}>
              <TextInput
                value={draft}
                placeholder={config.placeholder}
                disabled={saving}
                aria-label={ENTRY_ROOT_LABEL}
                title={draft || undefined}
                onChange={(event) => updateDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void commitDraft()
                }}
                styles={{
                  input: { fontFamily: 'var(--mantine-font-family-monospace)' },
                }}
                style={{ flex: '1 1 0', minWidth: 0 }}
              />
              {hasDraftChange ? (
                <Button
                  type="button"
                  disabled={saving}
                  onClick={() => void commitDraft()}
                  style={{ flexShrink: 0 }}
                >
                  应用
                </Button>
              ) : null}
              <Button
                type="button"
                variant={hasDraftChange ? 'light' : 'filled'}
                color={hasDraftChange ? 'gray' : undefined}
                disabled={saving}
                onClick={() => void pickRoot()}
                style={{ flexShrink: 0 }}
              >
                {entryRoot ? '更换目录' : '选择目录'}
              </Button>
              {noMachines && entryRoot ? (
                <Button
                  type="button"
                  variant="light"
                  color="gray"
                  disabled={saving}
                  leftSection={<RefreshCw size={14} strokeWidth={1.75} />}
                  onClick={() => void runRefresh()}
                  style={{ flexShrink: 0 }}
                >
                  重新识别
                </Button>
              ) : null}
            </Group>

            <Collapse
              expanded={Boolean(error)}
              keepMounted={false}
              transitionDuration={160}
            >
              {error ? (
                <Box pt="sm">
                  <Alert
                    color="red"
                    variant="light"
                    py="xs"
                    icon={<TriangleAlert size={14} strokeWidth={1.75} />}
                  >
                    <Text fz="xs">{error}</Text>
                  </Alert>
                </Box>
              ) : null}
            </Collapse>
          </Box>

          {skipped.length > 0 ? (
            <Box className={classes.skippedBox} p="xs">
              <Button
                type="button"
                variant="subtle"
                color="gray"
                size="compact-xs"
                leftSection={
                  skippedOpen ? (
                    <ChevronDown size={13} strokeWidth={1.75} />
                  ) : (
                    <ChevronRight size={13} strokeWidth={1.75} />
                  )
                }
                onClick={toggleSkipped}
              >
                <Group gap={4}>
                  <TriangleAlert size={13} strokeWidth={1.75} />
                  <Text span inherit>
                    {skipped.length} 个快捷方式已跳过
                  </Text>
                </Group>
              </Button>
              <Collapse expanded={skippedOpen}>
                <ScrollArea.Autosize mah={160} scrollbarSize={6}>
                  <Stack gap={4} mt="xs">
                    {skipped.map((item) => (
                      <Group
                        key={`${item.plant}/${item.file}`}
                        align="baseline"
                        gap="xs"
                      >
                        <Code fz="xs">
                          {item.plant}/{item.file}
                        </Code>
                        <Text fz="xs" c="dimmed">
                          {item.reason}
                        </Text>
                      </Group>
                    ))}
                  </Stack>
                </ScrollArea.Autosize>
              </Collapse>
            </Box>
          ) : null}
        </Stack>
      </Stack>
    </Center>
  )
}
