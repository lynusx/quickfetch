import { useMemo } from 'react'
import dayjs from 'dayjs'
import { Calendar, TriangleAlert } from 'lucide-react'
import { Alert, Box, MultiSelect, Select, Stack, Text } from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'

import { Field } from '@/components/field'
import { treeSelectClasses } from '@/components/tree-select'
import {
  selectCategoryConfig,
  selectCategoryError,
  useSettingsStore,
} from '@/features/settings/settingsStore'
import type { AoiImageKind, ScanCategory } from '@shared/ipc'
import { AOI_IMAGE_KIND_LABEL, PL_LEVELS } from '@shared/ipc'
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

interface PlantFilterPanelProps {
  category: ScanCategory
}

const PlantFilterPanel = ({ category }: PlantFilterPanelProps) => {
  const scope = scanScopeOf(category)
  const meta = SCAN_CATEGORY_META[category]
  const categoryConfig = useSettingsStore(selectCategoryConfig(category))
  const settingsError = useSettingsStore(selectCategoryError(category))

  const { date, shift, levels, imageKind } = scope.useSlice((state) => ({
    date: state.date,
    shift: state.shift,
    levels: state.levels,
    imageKind: state.imageKind,
  }))

  const isoDate = useMemo(() => toIsoDate(date), [date])

  const hasPlants = Boolean(
    categoryConfig.entryRoot &&
      categoryConfig.machines.some(
        (item) => !('stale' in item && item.stale),
      ),
  )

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

      <Box className={treeSelectClasses.filterGridWrap}>
        <Box className={treeSelectClasses.filterGrid}>
          <Box className={treeSelectClasses.filterCell}>
            <PlantMachinePicker category={category} />
          </Box>

          <Box className={treeSelectClasses.filterCell}>
            <Field label="日期">
              <DatePickerInput
                value={isoDate}
                onChange={(next) => {
                  if (!next) return
                  scope.setDate(toYYYYMMDD(next))
                }}
                placeholder="选择日期"
                valueFormat="YYYY-MM-DD"
                leftSection={<Calendar size={14} strokeWidth={1.75} />}
                leftSectionPointerEvents="none"
                aria-label={isoDate ? `选择日期，当前 ${isoDate}` : '选择日期'}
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
              <Field label="班次">
                <Select
                  value={shift}
                  onChange={(value) => {
                    if (value) scope.changeShift(value as '白班' | '夜班')
                  }}
                  data={[
                    { value: '白班', label: '白班' },
                    { value: '夜班', label: '夜班' },
                  ]}
                  maxDropdownHeight={260}
                  aria-label="班次"
                  allowDeselect={false}
                />
              </Field>
            </Box>
          )}

          {meta.requiresLevels ? (
            <Box className={treeSelectClasses.filterCell}>
              <Field label="缺陷等级">
                <MultiSelect
                  value={[...levels]}
                  onChange={(next) => {
                    const picked = new Set(next)
                    scope.setLevels(
                      PL_LEVELS.filter((level) => picked.has(level)),
                    )
                  }}
                  data={[...PL_LEVELS]}
                  placeholder={levels.length === 0 ? '选择缺陷等级' : undefined}
                  clearable
                  maxDropdownHeight={260}
                  classNames={{
                    pillsList: treeSelectClasses.treePillsList,
                    inputField:
                      levels.length > 0
                        ? `${treeSelectClasses.treeInputField} ${treeSelectClasses.treeInputFieldCompact}`
                        : treeSelectClasses.treeInputField,
                    pill: treeSelectClasses.treePill,
                  }}
                  aria-label="缺陷等级"
                />
              </Field>
            </Box>
          ) : null}

          {meta.hasImageKind && hasPlants ? (
            <Box className={treeSelectClasses.filterCell}>
              <Field label="图片类型">
                <Select
                  value={imageKind}
                  onChange={(value) => {
                    if (value) scope.setImageKind(value as AoiImageKind)
                  }}
                  data={(['whole', 'partial'] as AoiImageKind[]).map(
                    (value) => ({
                      value,
                      label: AOI_IMAGE_KIND_LABEL[value],
                    }),
                  )}
                  maxDropdownHeight={260}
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
      </Box>
    </Stack>
  )
}

export default PlantFilterPanel
