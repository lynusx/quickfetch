import { Fragment, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import {
  FolderOpen,
  Monitor,
  Moon,
  RotateCcw,
  Sun,
  TriangleAlert,
} from 'lucide-react'
import {
  Alert,
  Box,
  Button,
  Code,
  Collapse,
  Group,
  NumberInput,
  RollingNumber,
  SegmentedControl,
  Slider,
  Stack,
  Switch,
  Text,
  Tooltip,
} from '@mantine/core'
import type { SegmentedControlProps } from '@mantine/core'
import {
  useDebouncedCallback,
  useDisclosure,
  useReducedMotion,
} from '@mantine/hooks'

import { ConfirmModal } from '@/components/confirm-modal'
import { PageShell } from '@/components/page-shell/page-shell'
import { TopbarActionButton } from '@/components/topbar-action-button/topbar-action-button'
import { SettingsGroup } from './components/settings-group'
import { SettingsRow } from './components/settings-row'
import { StorageSettingsSection } from './components/storage-settings-section'
import { useToast } from '@/hooks/useToast'
import { UpdateSettingsSection } from '@/features/update/update-settings-section'
import { toErrorMessage } from '@/utils/error'
import {
  selectEnvOverrides,
  selectPreferences,
  useSettingsStore,
} from './settingsStore'
import type {
  AppPreferences,
  CopyConflictPolicy,
  CopyLayout,
  ExcelLayoutDirection,
  PerformanceProfile,
  PreferenceKey,
  ThemeAppearance,
  UiDensity,
  UiScale,
} from '@shared/ipc'
import {
  DEFAULT_EXCEL_HORIZONTAL_GROUP_SIZE,
  DEFAULT_EXCEL_VERTICAL_GROUP_SIZE,
  DEFAULT_PREFERENCES,
  EXCEL_LAYOUT_DIRECTION_LABEL,
  EXCEL_LAYOUT_DIRECTIONS,
  EXCEL_LAYOUT_GROUP_SIZE_RANGE,
  PERFORMANCE_PROFILES,
  PERFORMANCE_PROFILE_LABEL,
  PREFERENCE_ENV,
  PREFERENCE_RANGE,
  THEME_APPEARANCES,
  THEME_APPEARANCE_LABEL,
  UI_DENSITIES,
  UI_DENSITY_LABEL,
  UI_SCALES,
} from '@shared/ipc'
import {
  DEFAULT_HISTORY_LIMIT,
  HISTORY_LIMIT_RANGE,
} from '@shared/historyLimit'

const LAYOUTS: CopyLayout[] = ['flat', 'machine', 'type', 'machine-type']
const CONFLICTS: CopyConflictPolicy[] = ['rename', 'skip', 'overwrite']

const APPEARANCE_ICON: Record<ThemeAppearance, ReactNode> = {
  system: <Monitor size={14} strokeWidth={1.75} aria-hidden="true" />,
  light: <Sun size={14} strokeWidth={1.75} aria-hidden="true" />,
  dark: <Moon size={14} strokeWidth={1.75} aria-hidden="true" />,
}

const LAYOUT_SHORT_LABEL: Record<CopyLayout, string> = {
  flat: '平铺',
  machine: '机台',
  type: '不良类型',
  'machine-type': '机台·不良类型',
}

const CONFLICT_SHORT_LABEL: Record<CopyConflictPolicy, string> = {
  rename: '重命名',
  skip: '跳过',
  overwrite: '覆盖',
}

const PROFILE_HINT: Record<PerformanceProfile, string> = {
  low: '共享盘波动或电脑吃紧时选此档',
  standard: '日常默认推荐',
  high: '内网稳定且电脑空闲时选此档',
}

const PROFILE_KEYS: readonly PreferenceKey[] = [
  'scanConcurrency',
  'scanBatchSize',
  'copyConcurrency',
]

const PROFILE_HELP = PERFORMANCE_PROFILES.map((value, index) => (
  <Fragment key={value}>
    {index > 0 ? <br /> : null}
    {PERFORMANCE_PROFILE_LABEL[value]} → {PROFILE_HINT[value]}
  </Fragment>
))

/** 设置页分段控件：同控件内各选项按最宽项自动等宽（下限 56px），切换时滑块纯平移不伸缩且不截断长文案 */
const SettingsSegmentedControl = (props: SegmentedControlProps) => (
  <SegmentedControl
    size="xs"
    maw="100%"
    styles={{
      root: {
        display: 'inline-grid',
        gridAutoFlow: 'column',
        gridAutoColumns: 'minmax(56px, 1fr)',
      },
      label: {
        padding: '4px 10px',
      },
    }}
    {...props}
  />
)

interface SliderRowProps {
  label: string
  help: ReactNode
  value: number
  range: { min: number; max: number; step: number }
  /** 被环境变量接管时禁用滑杆并说明原因，不然用户会以为没保存上 */
  envName?: string
  onChange: (next: number) => void
}

/**
 * 数值设置：使用 Mantine Slider 原生 step，拖拽实时驱动 RollingNumber，松手后落盘。
 */
const SliderRow = ({
  label,
  help,
  value,
  range,
  envName,
  onChange,
}: SliderRowProps) => {
  const [draft, setDraft] = useState(value)
  const [syncedValue, setSyncedValue] = useState(value)
  const reducedMotion = useReducedMotion()
  const overridden = Boolean(envName)

  if (value !== syncedValue) {
    setSyncedValue(value)
    setDraft(value)
  }

  const commit = (next: number) => {
    setDraft(next)
    if (next !== value) onChange(next)
  }

  return (
    <SettingsRow
      label={label}
      help={help}
      description={
        overridden ? (
          <>
            已由环境变量 <Code>{envName}</Code> 接管，此处不生效
          </>
        ) : undefined
      }
    >
      <Box w={180} maw="100%">
        <Slider
          size="sm"
          value={draft}
          min={range.min}
          max={range.max}
          step={range.step}
          label={null}
          disabled={overridden}
          aria-label={label}
          onChange={setDraft}
          onChangeEnd={commit}
        />
      </Box>
      <Box
        w={32}
        style={{
          flexShrink: 0,
          display: 'flex',
          justifyContent: 'flex-end',
        }}
      >
        <RollingNumber
          value={draft}
          fz="sm"
          fw={500}
          c={overridden ? 'dimmed' : undefined}
          animationDuration={reducedMotion ? 0 : 220}
          timingFunction="cubic-bezier(0.2, 0, 0, 1)"
        />
      </Box>
    </SettingsRow>
  )
}

const SettingsPage = () => {
  const preferences = useSettingsStore(selectPreferences)
  const envOverrides = useSettingsStore(selectEnvOverrides)
  const saving = useSettingsStore((state) => state.saving)
  const error = useSettingsStore((state) => state.error)
  const clearError = useSettingsStore((state) => state.clearError)
  const save = useSettingsStore((state) => state.savePreferences)
  const historyLimit = useSettingsStore(
    (state) => state.settings?.historyLimit ?? DEFAULT_HISTORY_LIMIT,
  )
  const saveHistoryLimit = useSettingsStore((state) => state.saveHistoryLimit)
  const excelHistoryLimit = useSettingsStore(
    (state) => state.settings?.excelHistoryLimit ?? DEFAULT_HISTORY_LIMIT,
  )
  const saveExcelHistoryLimit = useSettingsStore(
    (state) => state.saveExcelHistoryLimit,
  )
  const load = useSettingsStore((state) => state.load)
  const { showToast } = useToast()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const requestedSection = searchParams.get('section')
  const errorCalloutRef = useRef<HTMLDivElement>(null)
  const [confirmReset, { open: openConfirmReset, close: closeConfirmReset }] =
    useDisclosure(false)

  const [draftGroupSize, setDraftGroupSize] = useState(
    preferences.excelLayoutGroupSize,
  )
  const [syncedGroupSize, setSyncedGroupSize] = useState(
    preferences.excelLayoutGroupSize,
  )
  if (preferences.excelLayoutGroupSize !== syncedGroupSize) {
    setSyncedGroupSize(preferences.excelLayoutGroupSize)
    setDraftGroupSize(preferences.excelLayoutGroupSize)
  }

  const commitGroupSize = useDebouncedCallback((next: number) => {
    void save({ excelLayoutGroupSize: next })
  }, 300)

  useEffect(() => {
    clearError()
    void load()
  }, [clearError, load])

  useEffect(() => {
    if (!error) return
    errorCalloutRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
    })
  }, [error])

  useEffect(() => {
    if (!requestedSection) return

    document
      .getElementById(requestedSection)
      ?.scrollIntoView({ block: 'start' })
  }, [requestedSection, location.key])

  const patch = (next: Partial<AppPreferences>) => {
    void save(next)
  }

  const openLogDir = async () => {
    try {
      const openError = await window.electronAPI.openLogDir()

      if (openError) showToast('无法打开日志目录', openError, 'error')
    } catch (err) {
      showToast('无法打开日志目录', toErrorMessage(err, '请稍后重试'), 'error')
    }
  }

  const envName = (key: PreferenceKey) =>
    envOverrides.includes(key) ? PREFERENCE_ENV[key] : undefined

  const profileEnvNames = PROFILE_KEYS.filter((key) =>
    envOverrides.includes(key),
  ).map((key) => PREFERENCE_ENV[key])
  const allProfileOverridden = profileEnvNames.length === PROFILE_KEYS.length
  const copyBatchOverridden = envOverrides.includes('copyBatchSize')

  const resetAllSettings = async () => {
    closeConfirmReset()
    const nextPrefs: Partial<AppPreferences> = {
      appearance: DEFAULT_PREFERENCES.appearance,
      density: DEFAULT_PREFERENCES.density,
      scale: DEFAULT_PREFERENCES.scale,
      copyLayout: DEFAULT_PREFERENCES.copyLayout,
      copyConflict: DEFAULT_PREFERENCES.copyConflict,
      excelLayoutDirection: DEFAULT_PREFERENCES.excelLayoutDirection,
      excelLayoutGroupSize: DEFAULT_PREFERENCES.excelLayoutGroupSize,
      updateAutoCheckEnabled: DEFAULT_PREFERENCES.updateAutoCheckEnabled,
      debugLogEnabled: DEFAULT_PREFERENCES.debugLogEnabled,
    }

    if (!allProfileOverridden) {
      nextPrefs.performanceProfile = DEFAULT_PREFERENCES.performanceProfile
    }

    if (!copyBatchOverridden) {
      nextPrefs.copyBatchSize = DEFAULT_PREFERENCES.copyBatchSize
    }

    const [prefsOk, historyOk, excelHistoryOk] = await Promise.all([
      save(nextPrefs),
      historyLimit !== DEFAULT_HISTORY_LIMIT
        ? saveHistoryLimit(DEFAULT_HISTORY_LIMIT)
        : Promise.resolve(true),
      excelHistoryLimit !== DEFAULT_HISTORY_LIMIT
        ? saveExcelHistoryLimit(DEFAULT_HISTORY_LIMIT)
        : Promise.resolve(true),
    ])

    if (!prefsOk || !historyOk || !excelHistoryOk) return

    const hasSkippedEnv = allProfileOverridden || copyBatchOverridden
    showToast(
      '已重置设置',
      hasSkippedEnv
        ? '可调选项已恢复默认（环境变量接管项保持不变）'
        : '设置页全部选项已恢复默认',
      'info',
    )
  }

  return (
    <PageShell
      title="设置"
      contentMaxWidth="clamp(760px, 68%, 1080px)"
      actions={
        <Tooltip label="重置所有设置">
          <TopbarActionButton
            loading={saving}
            aria-label="重置所有设置"
            onClick={openConfirmReset}
          >
            <RotateCcw size={16} strokeWidth={1.75} />
          </TopbarActionButton>
        </Tooltip>
      }
    >
      <Collapse
        expanded={Boolean(error)}
        keepMounted={false}
        transitionDuration={160}
      >
        {error ? (
          <Box ref={errorCalloutRef} mb="md">
            <Alert
              color="red"
              variant="light"
              role="alert"
              title="保存失败"
              withCloseButton
              onClose={clearError}
              icon={<TriangleAlert size={16} strokeWidth={1.75} />}
            >
              <Text fz="xs">{error}</Text>
            </Alert>
          </Box>
        ) : null}
      </Collapse>

      <Stack gap="lg">
        <SettingsGroup id="appearance" title="外观">
          <SettingsRow label="明暗">
            <SettingsSegmentedControl
              aria-label="明暗"
              value={preferences.appearance}
              onChange={(value) =>
                patch({ appearance: value as ThemeAppearance })
              }
              data={THEME_APPEARANCES.map((value) => ({
                value,
                label: (
                  <Group gap={6} wrap="nowrap" justify="center">
                    {APPEARANCE_ICON[value]}
                    <Text span inherit>
                      {THEME_APPEARANCE_LABEL[value]}
                    </Text>
                  </Group>
                ),
              }))}
            />
          </SettingsRow>

          <SettingsRow label="界面密度">
            <SettingsSegmentedControl
              aria-label="界面密度"
              value={preferences.density}
              onChange={(value) => patch({ density: value as UiDensity })}
              data={UI_DENSITIES.map((value) => ({
                value,
                label: UI_DENSITY_LABEL[value],
              }))}
            />
          </SettingsRow>

          <SettingsRow label="界面缩放">
            <SettingsSegmentedControl
              aria-label="界面缩放"
              value={String(preferences.scale)}
              onChange={(value) => patch({ scale: Number(value) as UiScale })}
              data={UI_SCALES.map((value) => ({
                value: String(value),
                label: `${value}%`,
              }))}
            />
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup id="scan-copy" title="扫描与复制">
          <SettingsRow label="分组方式">
            <SettingsSegmentedControl
              aria-label="分组方式"
              value={preferences.copyLayout}
              onChange={(value) => patch({ copyLayout: value as CopyLayout })}
              data={LAYOUTS.map((value) => ({
                value,
                label: LAYOUT_SHORT_LABEL[value],
              }))}
            />
          </SettingsRow>

          <SettingsRow label="同名文件">
            <SettingsSegmentedControl
              aria-label="同名文件"
              value={preferences.copyConflict}
              onChange={(value) =>
                patch({ copyConflict: value as CopyConflictPolicy })
              }
              data={CONFLICTS.map((value) => ({
                value,
                label: CONFLICT_SHORT_LABEL[value],
              }))}
            />
          </SettingsRow>

          <SliderRow
            label="历史记录保留条数"
            help={`默认保留 ${DEFAULT_HISTORY_LIMIT} 条，超出后自动删除最旧的记录。`}
            value={historyLimit}
            range={HISTORY_LIMIT_RANGE}
            onChange={(next) => void saveHistoryLimit(next)}
          />
        </SettingsGroup>

        <SettingsGroup id="excel" title="Excel 解析">
          <SettingsRow
            label="排列方式"
            help="控制工序块的排列方向与每组行数/列数；在 Excel 解析页调整时也会自动同步保存。"
          >
            <Group gap="xs" wrap="nowrap">
              <SettingsSegmentedControl
                aria-label="排列方向"
                value={preferences.excelLayoutDirection}
                onChange={(value) => {
                  const direction = value as ExcelLayoutDirection
                  if (direction === preferences.excelLayoutDirection) return
                  const prevDefault =
                    preferences.excelLayoutDirection === 'horizontal'
                      ? DEFAULT_EXCEL_HORIZONTAL_GROUP_SIZE
                      : DEFAULT_EXCEL_VERTICAL_GROUP_SIZE
                  const nextDefault =
                    direction === 'horizontal'
                      ? DEFAULT_EXCEL_HORIZONTAL_GROUP_SIZE
                      : DEFAULT_EXCEL_VERTICAL_GROUP_SIZE
                  const nextGroupSize =
                    draftGroupSize === prevDefault
                      ? nextDefault
                      : draftGroupSize
                  commitGroupSize.cancel()
                  setDraftGroupSize(nextGroupSize)
                  patch({
                    excelLayoutDirection: direction,
                    excelLayoutGroupSize: nextGroupSize,
                  })
                }}
                data={EXCEL_LAYOUT_DIRECTIONS.map((value) => ({
                  value,
                  label: EXCEL_LAYOUT_DIRECTION_LABEL[value],
                }))}
              />
              <NumberInput
                size="xs"
                w={84}
                min={EXCEL_LAYOUT_GROUP_SIZE_RANGE.min}
                max={EXCEL_LAYOUT_GROUP_SIZE_RANGE.max}
                step={EXCEL_LAYOUT_GROUP_SIZE_RANGE.step}
                allowDecimal={false}
                allowNegative={false}
                clampBehavior="strict"
                value={draftGroupSize}
                onChange={(value) => {
                  if (typeof value === 'number') {
                    setDraftGroupSize(value)
                    commitGroupSize(value)
                  }
                }}
                onBlur={() => {
                  commitGroupSize.flush()
                }}
                suffix={
                  preferences.excelLayoutDirection === 'vertical'
                    ? ' 行'
                    : ' 列'
                }
                aria-label={
                  preferences.excelLayoutDirection === 'vertical'
                    ? '设置垂直排列行数'
                    : '设置水平排列列数'
                }
              />
            </Group>
          </SettingsRow>

          <SliderRow
            label="历史记录保留条数"
            help={`默认保留 ${DEFAULT_HISTORY_LIMIT} 条，超出后自动删除最旧的记录。`}
            value={excelHistoryLimit}
            range={HISTORY_LIMIT_RANGE}
            onChange={(next) => void saveExcelHistoryLimit(next)}
          />
        </SettingsGroup>

        <SettingsGroup id="performance" title="性能">
          <SettingsRow
            label="性能档位"
            help={PROFILE_HELP}
            description={
              profileEnvNames.length > 0 ? (
                <>
                  {allProfileOverridden
                    ? '已由环境变量 '
                    : '部分参数已由环境变量 '}
                  {profileEnvNames.map((name, index) => (
                    <Fragment key={name}>
                      {index > 0 ? '、' : null}
                      <Code>{name}</Code>
                    </Fragment>
                  ))}
                  {allProfileOverridden
                    ? ' 全部接管，此处不生效'
                    : ' 接管，其余仍随档位生效'}
                </>
              ) : undefined
            }
          >
            <SettingsSegmentedControl
              aria-label="性能档位"
              disabled={allProfileOverridden}
              value={preferences.performanceProfile}
              onChange={(value) => {
                if (!allProfileOverridden) {
                  patch({ performanceProfile: value as PerformanceProfile })
                }
              }}
              data={PERFORMANCE_PROFILES.map((value) => ({
                value,
                label: PERFORMANCE_PROFILE_LABEL[value],
              }))}
            />
          </SettingsRow>
          <SliderRow
            label="每批复制文件"
            help="默认 5 会将标准/高速档位的实际复制并发限制在 5；如需发挥高速档位吞吐，可调高至 10–20（单批越大进度刷新越慢）。"
            value={preferences.copyBatchSize}
            range={PREFERENCE_RANGE.copyBatchSize}
            envName={envName('copyBatchSize')}
            onChange={(next) => patch({ copyBatchSize: next })}
          />
        </SettingsGroup>

        <UpdateSettingsSection />

        <StorageSettingsSection />

        <SettingsGroup id="logging" title="调试日志">
          <SettingsRow label="启用调试日志">
            <Switch
              checked={preferences.debugLogEnabled}
              aria-label="启用调试日志"
              onChange={(event) =>
                patch({ debugLogEnabled: event.currentTarget.checked })
              }
            />
          </SettingsRow>

          <SettingsRow label="日志目录">
            <Button
              type="button"
              variant="light"
              color="gray"
              size="xs"
              leftSection={<FolderOpen size={14} strokeWidth={1.75} />}
              onClick={() => void openLogDir()}
            >
              打开
            </Button>
          </SettingsRow>
        </SettingsGroup>
      </Stack>

      <ConfirmModal
        opened={confirmReset}
        onClose={closeConfirmReset}
        onConfirm={() => void resetAllSettings()}
        title="重置所有设置？"
        description="将恢复本页全部外观、扫描与复制、Excel 解析、性能、更新与调试日志选项为默认值；历史记录与各品类的入口目录和不良类型清单不受影响。"
        confirmLabel="确认重置"
        confirmColor="red"
        loading={saving}
      />
    </PageShell>
  )
}

export default SettingsPage
