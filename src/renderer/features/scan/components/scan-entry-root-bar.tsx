import { useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Monitor,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Center,
  Code,
  Collapse,
  EmptyState,
  Group,
  Popover,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'

import { useToast } from '@/hooks/useToast'
import {
  selectCategoryConfig,
  selectCategoryError,
  useSettingsStore,
} from '@/features/settings'
import type { EntrySetupResult, ScanCategory, SkippedLink } from '@shared/ipc'
import { SCAN_CATEGORY_LABEL } from '@shared/scanCategories'
import { ensureCategoryNetwork } from '../networkGuardStore'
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
    placeholder: '\\\\10.108.x.x\\share\\力禧特',
    pickTitle: '选择力禧特快捷方式入口目录',
    hint: '每个含 .lnk 的子目录识别为一个厂区，机台地址来自快捷方式目标。',
  },
  pl: {
    placeholder: '\\\\10.108.x.x\\share\\利珀',
    pickTitle: '选择利珀快捷方式入口目录',
    hint: '每个含 .lnk 的子目录识别为一个厂区，机台地址来自快捷方式目标。',
  },
  aoi: {
    placeholder: '\\\\10.108.x.x\\share\\森标-在线AOI',
    pickTitle: '选择森标 AOI 快捷方式入口目录',
    hint: '每个含 .lnk 的子目录识别为一个厂区，机台地址来自快捷方式目标。',
  },
  el: {
    placeholder: '\\\\10.108.164.2\\qj-dc-el\\DC',
    pickTitle: '选择 EL 入口目录',
    hint: '目录层级需为 <机台>/EL/<日期>/<班次>/<时段>/<类型>。',
  },
}

const extractDirTail = (path: string): string => {
  const segments = path.split(/[\\/]+/).filter(Boolean)
  return segments[segments.length - 1] ?? path
}

const useEntryRootActions = (
  category: ScanCategory,
  onChanged?: () => void,
) => {
  const { showToast } = useToast()

  const categoryConfig = useSettingsStore(selectCategoryConfig(category))
  const saving = useSettingsStore((state) => state.saving)
  const error = useSettingsStore(selectCategoryError(category))
  const setupEntry = useSettingsStore((state) => state.setupEntry)
  const refreshEntry = useSettingsStore((state) => state.refreshEntry)
  const clearEntry = useSettingsStore((state) => state.clearEntry)
  const clearError = useSettingsStore((state) => state.clearError)

  const entryRoot = categoryConfig.entryRoot
  const skipped: SkippedLink[] = category === 'el' ? [] : categoryConfig.skipped

  const [draft, setDraft] = useState(entryRoot ?? '')
  const [prevEntryRoot, setPrevEntryRoot] = useState(entryRoot)

  if (entryRoot !== prevEntryRoot) {
    setPrevEntryRoot(entryRoot)
    setDraft(entryRoot ?? '')
  }

  const updateDraft = (value: string) => {
    setDraft(value)
    if (error) clearError(category)
  }

  const resetDraft = () => {
    setDraft(entryRoot ?? '')
    if (error) clearError(category)
  }

  const announce = (result: EntrySetupResult | null, path?: string) => {
    if (!result) return

    if (category === 'el') {
      showToast(
        path ? '入口目录已更新' : '机台已重新识别',
        path ?? entryRoot ?? '',
        'info',
      )
      onChanged?.()
      return
    }

    const parts: string[] = []
    if (result.added) parts.push(`${result.added} 台新增`)
    if (result.removed) parts.push(`${result.removed} 台已从入口移除`)
    if (result.relocated) parts.push(`${result.relocated} 台位置已更新`)

    showToast('机台识别完成', parts.join('，') || '机台列表无变化', 'info')
    onChanged?.()
  }

  const runRefresh = async (): Promise<void> => {
    if (category !== 'aoi' && !(await ensureCategoryNetwork(category))) return
    announce(await refreshEntry(category))
  }

  const pickRoot = async () => {
    if (category === 'el' && !(await ensureCategoryNetwork('el'))) return
    const config = CATEGORY_CONFIG[category]
    const picked = await window.electronAPI.pickDirectory({
      title: config.pickTitle,
    })
    if (!picked) return

    setDraft(picked.path)
    const result = await setupEntry(category, picked.path)
    announce(result, picked.path)
  }

  const commitDraft = async (): Promise<'saved' | 'cleared' | 'noop'> => {
    const trimmed = draft.trim()
    if (!trimmed) {
      if (error) clearError(category)
      if (!entryRoot) return 'noop'
      return (await runClear()) ? 'cleared' : 'noop'
    }
    if (trimmed === (entryRoot ?? '')) return 'noop'
    if (category === 'el' && !(await ensureCategoryNetwork('el'))) return 'noop'
    const result = await setupEntry(category, trimmed)
    announce(result, trimmed)
    return result ? 'saved' : 'noop'
  }

  const runClear = async (): Promise<boolean> => {
    const ok = await clearEntry(category)
    if (!ok) return false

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
    config: CATEGORY_CONFIG[category],
    entryRoot,
    skipped,
    saving,
    error,
    draft,
    updateDraft,
    resetDraft,
    pickRoot,
    commitDraft,
    runRefresh,
    runClear,
  }
}

interface ScanEntryRootBarProps {
  category: ScanCategory
  disabled?: boolean
  disabledReason?: string | null
  onChanged?: () => void
}

/**
 * 扫描页吸顶标题栏右侧的紧凑「入口目录触发器」。
 */
export const ScanEntryRootBar = ({
  category,
  disabled = false,
  disabledReason,
  onChanged,
}: ScanEntryRootBarProps) => {
  const {
    config,
    entryRoot,
    saving,
    error,
    draft,
    updateDraft,
    resetDraft,
    pickRoot,
    commitDraft,
    runRefresh,
    runClear,
  } = useEntryRootActions(category, onChanged)

  const [
    open,
    { open: openPopover, close: closePopover, toggle: togglePopover },
  ] = useDisclosure(false)
  const isDisabled = disabled || saving
  const configured = Boolean(entryRoot)
  const hasDraftChange =
    draft.trim().length > 0 && draft.trim() !== (entryRoot ?? '')
  const refreshLabel =
    category === 'lxt' || category === 'pl'
      ? '重新识别入口并探测共享'
      : category === 'aoi'
        ? '重新识别入口'
        : '重新识别机台'

  const triggerButton = (
    <Button
      type="button"
      variant="light"
      color={configured ? 'gray' : undefined}
      size="xs"
      disabled={isDisabled}
      onClick={() => {
        if (!isDisabled) togglePopover()
      }}
      leftSection={<Monitor size={14} strokeWidth={1.75} />}
      rightSection={<ChevronDown size={12} strokeWidth={1.75} />}
    >
      <Text fz="xs" maw={160} truncate>
        {configured && entryRoot
          ? extractDirTail(entryRoot)
          : `配置${ENTRY_ROOT_LABEL}`}
      </Text>
    </Button>
  )

  const tooltipContent =
    isDisabled && disabledReason
      ? disabledReason
      : configured && entryRoot
        ? entryRoot
        : null

  return (
    <Popover
      opened={open}
      onChange={(next) => {
        if (next) {
          openPopover()
        } else {
          closePopover()
          resetDraft()
        }
      }}
      width={420}
      position="bottom-end"
      shadow="md"
    >
      <Popover.Target>
        {tooltipContent ? (
          <Tooltip label={tooltipContent}>
            <Box component="span" tabIndex={isDisabled ? 0 : undefined}>
              {triggerButton}
            </Box>
          </Tooltip>
        ) : (
          triggerButton
        )}
      </Popover.Target>

      <Popover.Dropdown>
        <Stack gap="sm">
          <Group justify="space-between" gap="xs">
            <Text fz="sm" fw={500}>
              {ENTRY_ROOT_LABEL}
            </Text>
            {configured ? (
              <Group gap={4} wrap="nowrap">
                <Tooltip label="清空入口目录">
                  <ActionIcon
                    type="button"
                    variant="subtle"
                    color="gray"
                    size="sm"
                    aria-label="清空入口目录"
                    disabled={isDisabled}
                    onClick={() => {
                      void runClear().then((ok) => {
                        if (ok) closePopover()
                      })
                    }}
                  >
                    <Trash2 size={13} strokeWidth={1.75} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label={refreshLabel}>
                  <ActionIcon
                    type="button"
                    variant="subtle"
                    color="gray"
                    size="sm"
                    aria-label={refreshLabel}
                    disabled={isDisabled}
                    loading={saving}
                    onClick={() => void runRefresh()}
                  >
                    <RefreshCw size={13} strokeWidth={1.75} />
                  </ActionIcon>
                </Tooltip>
              </Group>
            ) : null}
          </Group>

          <Group gap="xs" wrap="nowrap" miw={0}>
            <TextInput
              value={draft}
              placeholder={config.placeholder}
              disabled={isDisabled}
              aria-label={ENTRY_ROOT_LABEL}
              title={draft || undefined}
              onChange={(event) => updateDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  void commitDraft().then((outcome) => {
                    if (outcome === 'cleared') closePopover()
                  })
                }
              }}
              size="xs"
              styles={{
                input: { fontFamily: 'var(--mantine-font-family-monospace)' },
              }}
              style={{ flex: '1 1 0', minWidth: 0 }}
            />
            {hasDraftChange ? (
              <Button
                type="button"
                size="xs"
                disabled={isDisabled}
                onClick={() => void commitDraft()}
                style={{ flexShrink: 0 }}
              >
                应用
              </Button>
            ) : null}
            <Button
              type="button"
              variant="light"
              color="gray"
              size="xs"
              disabled={isDisabled}
              onClick={() => void pickRoot()}
              style={{ flexShrink: 0 }}
            >
              {configured ? '更换目录' : '选择目录'}
            </Button>
          </Group>
        </Stack>

        <Collapse
          expanded={Boolean(error)}
          keepMounted={false}
          transitionDuration={160}
        >
          {error ? (
            <Box pt="xs">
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
      </Popover.Dropdown>
    </Popover>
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
  } = useEntryRootActions(category, onChanged)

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
          vars={() => ({
            root: { '--empty-state-indicator-size': '2rem' },
          })}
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
