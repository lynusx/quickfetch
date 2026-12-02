import { useMemo, useState } from 'react'
import dayjs from 'dayjs'
import {
  Calendar,
  CircleCheck,
  Image as ImageIcon,
  SunMoon,
  TriangleAlert,
} from 'lucide-react'
import {
  Alert,
  Badge,
  Box,
  MultiSelect,
  Select,
  Stack,
  Text,
} from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'

import { Field } from '@/components/field'
import { treeSelectClasses } from '@/components/tree-select'
import { useSettingsStore } from '@/features/settings'
import type { AoiImageKind, ScanCategory } from '@shared/ipc'
import { AOI_IMAGE_DIRS, PL_LEVELS } from '@shared/ipc'
import { SCAN_CATEGORY_META } from '@shared/scanCategories'

import { scanScopeOf } from '../scanScope'
import PlantMachinePicker from './plant-machine-picker'
import ShiftSlotPicker from './shift-slot-picker'
import TypePicker from './type-picker'

/** 将 YYYYMMDD 或 YYYY-MM-DD 规范化为 Mantine Dates 接受的 YYYY-MM-DD 字符串 */
const toIsoDate = (val?: string): string | null => {
  if (!val) return null
  const cleaned = val.replace(/-/g, '').trim()
  if (cleaned.length !== 8) return null
  const iso = `${cleaned.slice(0, 4)}-${cleaned.slice(4, 6)}-${cleaned.slice(6, 8)}`
  return dayjs(iso, 'YYYY-MM-DD', true).isValid() ? iso : null
}

/** 将 YYYY-MM-DD 格式化为业务层使用的 YYYYMMDD 字符串 */
const toYYYYMMDD = (iso: string): string => iso.replace(/-/g, '')

/** 「今天 / 昨天 / 前天」，其他日期不额外标注 */
const relativeLabel = (iso: string | null, todayIso: string): string | null => {
  if (!iso) return null
  const diff = dayjs(iso)
    .startOf('day')
    .diff(dayjs(todayIso).startOf('day'), 'day')
  if (diff === 0) return '今天'
  if (diff === -1) return '昨天'
  if (diff === -2) return '前天'
  return null
}

interface PlantFilterPanelProps {
  category: ScanCategory
}

const PlantFilterPanel = ({ category }: PlantFilterPanelProps) => {
  const scope = scanScopeOf(category)
  const meta = SCAN_CATEGORY_META[category]
  const settings = useSettingsStore((state) => state.settings)
  const settingsError = useSettingsStore((state) => state.error)

  const { date, shift, levels, imageKind } = scope.useSlice((state) => ({
    date: state.date,
    shift: state.shift,
    levels: state.levels,
    imageKind: state.imageKind,
  }))

  const [todayIso, setTodayIso] = useState(() => dayjs().format('YYYY-MM-DD'))
  const isoDate = useMemo(() => toIsoDate(date), [date])
  const relativeDate = useMemo(
    () => relativeLabel(isoDate, todayIso),
    [isoDate, todayIso],
  )

  const syncToday = () => {
    const current = dayjs().format('YYYY-MM-DD')
    if (current !== todayIso) setTodayIso(current)
  }

  const { configured, activeMachines } = scope.projectMachines(settings)
  const hasPlants = configured && activeMachines.length > 0
  const showImageKind = meta.hasImageKind && hasPlants
  const fieldCount = 4 + (meta.requiresLevels ? 1 : 0) + (showImageKind ? 1 : 0)

  return (
    <Stack gap="sm">
      {settingsError ? (
        <Alert
          color="red"
          variant="light"
          py="xs"
          icon={<TriangleAlert size={14} strokeWidth={1.75} />}
        >
          <Text fz="xs">{settingsError}</Text>
        </Alert>
      ) : null}

      <Box className={treeSelectClasses.filterGrid} data-count={fieldCount}>
        <Box className={treeSelectClasses.filterCell}>
          <PlantMachinePicker category={category} />
        </Box>

        <Box className={treeSelectClasses.filterCell}>
          <Field label="日期" icon={<Calendar size={15} strokeWidth={1.75} />}>
            <DatePickerInput
              value={isoDate}
              onChange={(next) => {
                if (!next) return
                syncToday()
                scope.setDate(toYYYYMMDD(next))
              }}
              popoverProps={{ onOpen: syncToday }}
              placeholder="选择日期"
              valueFormat="YYYY-MM-DD"
              leftSection={<Calendar size={14} strokeWidth={1.75} />}
              leftSectionPointerEvents="none"
              rightSection={
                relativeDate ? (
                  <Badge size="xs" variant="light">
                    {relativeDate}
                  </Badge>
                ) : null
              }
              rightSectionWidth={relativeDate ? 52 : undefined}
              rightSectionPointerEvents="none"
              aria-label={`选择日期，当前 ${isoDate ?? '选择日期'}`}
              classNames={{ input: 'tabular' }}
            />
          </Field>
        </Box>

        {meta.hasSlots ? (
          <Box className={treeSelectClasses.filterCell}>
            <ShiftSlotPicker category={category} />
          </Box>
        ) : (
          <Box className={treeSelectClasses.filterCell}>
            <Field label="班次" icon={<SunMoon size={15} strokeWidth={1.75} />}>
              <Select
                value={shift}
                onChange={(value) => {
                  if (value) scope.changeShift(value as '白班' | '夜班')
                }}
                data={[
                  { value: '白班', label: '白班' },
                  { value: '夜班', label: '夜班' },
                ]}
                aria-label="班次"
                allowDeselect={false}
              />
            </Field>
          </Box>
        )}

        {meta.requiresLevels ? (
          <Box className={treeSelectClasses.filterCell}>
            <Field
              label="等级"
              icon={<CircleCheck size={15} strokeWidth={1.75} />}
            >
              <MultiSelect
                value={[...levels]}
                onChange={(next) => {
                  const picked = new Set(next)
                  scope.setLevels(
                    PL_LEVELS.filter((level) => picked.has(level)),
                  )
                }}
                data={[...PL_LEVELS]}
                placeholder={levels.length === 0 ? '选择等级' : undefined}
                clearable
                classNames={{
                  pillsList:
                    levels.length > 0
                      ? `${treeSelectClasses.treePillsList} ${treeSelectClasses.treePillsListFilled}`
                      : treeSelectClasses.treePillsList,
                  inputField:
                    levels.length > 0
                      ? `${treeSelectClasses.treeInputField} ${treeSelectClasses.treeInputFieldCompact}`
                      : treeSelectClasses.treeInputField,
                  pill: treeSelectClasses.treePill,
                }}
                aria-label="等级"
              />
            </Field>
          </Box>
        ) : null}

        {meta.hasImageKind && hasPlants ? (
          <Box className={treeSelectClasses.filterCell}>
            <Field
              label="图片类型"
              icon={<ImageIcon size={15} strokeWidth={1.75} />}
            >
              <Select
                value={imageKind}
                onChange={(value) => {
                  if (value) scope.setImageKind(value as AoiImageKind)
                }}
                data={(['whole', 'partial'] as AoiImageKind[]).map((value) => ({
                  value,
                  label: AOI_IMAGE_DIRS[value],
                }))}
                aria-label="图片类型"
                allowDeselect={false}
              />
            </Field>
          </Box>
        ) : null}

        <Box className={treeSelectClasses.filterCell}>
          <TypePicker category={category} />
        </Box>
      </Box>
    </Stack>
  )
}

export default PlantFilterPanel
