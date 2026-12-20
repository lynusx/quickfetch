import { useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  FolderOpen,
  FolderX,
  RefreshCw,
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
import type { ScanCategory, SkippedLink } from '@shared/ipc'
import { SCAN_CATEGORY_LABEL } from '@shared/scanCategories'
import {
  ENTRY_ROOT_CATEGORY_CONFIG,
  entryRootController,
} from '../entryRootController'
import type { EntryRootActionResult } from '../entryRootController'
import classes from '../scan.module.css'

const ENTRY_ROOT_LABEL = '入口目录'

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

  const handleActionResult = (result: EntryRootActionResult): void => {
    if (result.status === 'ok') {
      showToast(result.toast.title, result.toast.message, result.toast.type)
      onChanged?.()
      return
    }
    if (result.status === 'error' && result.toast) {
      showToast(result.toast.title, result.toast.message, result.toast.type)
    }
  }

  const pickRoot = async () => {
    const result = await entryRootController.pickEntryRoot(category, {
      consumeErrorForToast: toastErrors,
      onPicked,
    })
    handleActionResult(result)
  }

  const runRefresh = async () => {
    const result = await entryRootController.refreshEntryRoot(category, {
      consumeErrorForToast: toastErrors,
    })
    handleActionResult(result)
  }

  const runClear = async () => {
    const result = await entryRootController.clearEntryRoot(category, {
      consumeErrorForToast: toastErrors,
    })
    handleActionResult(result)
  }

  const commitPath = async (rawPath: string) => {
    const result = await entryRootController.commitEntryRoot(
      category,
      rawPath,
      { consumeErrorForToast: toastErrors },
    )
    handleActionResult(result)
  }

  return {
    entryRoot,
    saving,
    pickRoot,
    runRefresh,
    runClear,
    commitPath,
  }
}

const useEntryRootSetup = (
  category: ScanCategory,
  options: { onChanged?: () => void } = {},
) => {
  const categoryConfig = useSettingsStore(selectCategoryConfig(category))
  const error = useSettingsStore(selectCategoryError(category))
  const clearError = useSettingsStore((state) => state.clearError)
  const entryRoot = categoryConfig.entryRoot
  const skipped: SkippedLink[] = category === 'el' ? [] : categoryConfig.skipped

  const [draft, setDraft] = useState(entryRoot ?? '')
  const [prevEntryRoot, setPrevEntryRoot] = useState(entryRoot)

  if (entryRoot !== prevEntryRoot) {
    setPrevEntryRoot(entryRoot)
    setDraft(entryRoot ?? '')
  }

  const { saving, pickRoot, runRefresh, commitPath } = useEntryRootMutations(
    category,
    {
      onChanged: options.onChanged,
      onPicked: setDraft,
    },
  )

  const updateDraft = (value: string) => {
    setDraft(value)
    if (error) clearError(category)
  }

  const commitDraft = () => commitPath(draft)

  return {
    config: ENTRY_ROOT_CATEGORY_CONFIG[category],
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
        actionHint={configured ? '点击更换目录' : '点击选择目录'}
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
                    label: '刷新机台列表',
                    icon: <RefreshCw size={14} strokeWidth={1.75} />,
                    onClick: () => void runRefresh(),
                  },
                  {
                    key: 'clear',
                    label: '移除入口目录',
                    icon: <FolderX size={14} strokeWidth={1.75} />,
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
          title="移除入口目录？"
          description={
            category === 'lxt' || category === 'pl'
              ? `将清除${SCAN_CATEGORY_LABEL[category]}的入口目录配置与机台共享探测缓存，并回到初始配置状态（不会删除磁盘上的任何文件）。`
              : `将清除${SCAN_CATEGORY_LABEL[category]}的入口目录配置，并回到初始配置状态（不会删除磁盘上的任何文件）。`
          }
          confirmLabel="确认移除"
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
    ? `${SCAN_CATEGORY_LABEL[category]}入口目录下没有可用机台`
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
