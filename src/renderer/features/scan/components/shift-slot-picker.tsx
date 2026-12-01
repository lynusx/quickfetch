import { useMemo, useState } from 'react'
import { SunMoon } from 'lucide-react'
import { CheckboxIndicator, Pill, Text, TreeSelect } from '@mantine/core'
import type { TreeNodeData, TreeSelectRenderNodePayload } from '@mantine/core'

import { Field } from '@/components/field'
import type { ScanCategory } from '@shared/ipc'

import type { ScanShift } from '../scanScope'
import { SCAN_SHIFTS, scanScopeOf } from '../scanScope'
import classes from '../scan.module.css'
import { TreeGroupRow } from './tree-select-shared'
import { getTreeSelectClassNames } from './treeSelectClassNames'

const SHIFT_NODE_PREFIX = 'shift:'

const shiftNodeValue = (shift: ScanShift): string =>
  `${SHIFT_NODE_PREFIX}${shift}`

interface ShiftGroupMeta {
  shift: ScanShift
  slots: string[]
}

interface ShiftSlotPickerProps {
  category: ScanCategory
}

/**
 * Shift Slot Picker（班次 / 时段 TreeSelect 选择器）。
 *
 * - 两级树（班次 > 时段），单班次互斥、跨班次自动切换
 * - 勾选父级班次节点全选该班次全部 12 个时段，再次点击清空
 */
const ShiftSlotPicker = ({ category }: ShiftSlotPickerProps) => {
  const scope = scanScopeOf(category)

  const { shift, slots } = scope.useSlice((state) => ({
    shift: state.shift,
    slots: state.slots,
  }))

  const [expandedValues, setExpandedValues] = useState<string[]>([])
  const [searchValue, setSearchValue] = useState('')

  const selectedSet = useMemo(() => new Set(slots), [slots])

  const { treeData, groupMetaMap, slotOwnerMap, allShiftValues } =
    useMemo(() => {
      const groups = new Map<string, ShiftGroupMeta>()
      const owners = new Map<string, ScanShift>()
      const expandableValues: string[] = []

      const data: TreeNodeData[] = SCAN_SHIFTS.map((shiftItem) => {
        const nodeVal = shiftNodeValue(shiftItem)
        const shiftSlots = scope.availableSlots(shiftItem)

        expandableValues.push(nodeVal)
        groups.set(nodeVal, { shift: shiftItem, slots: shiftSlots })

        for (const slot of shiftSlots) {
          owners.set(slot, shiftItem)
        }

        return {
          value: nodeVal,
          label: shiftItem,
          children: shiftSlots.map((slot) => ({
            value: slot,
            label: slot,
          })),
        }
      })

      return {
        treeData: data,
        groupMetaMap: groups,
        slotOwnerMap: owners,
        allShiftValues: expandableValues,
      }
    }, [scope])

  const activeShiftTotal = scope.availableSlots(shift).length

  const handleDropdownOpen = () => {
    if (slots.length > 0) {
      setExpandedValues([shiftNodeValue(shift)])
      return
    }

    setExpandedValues(allShiftValues)
  }

  const handleTreeChange = (nextSlots: string[]) => {
    const added = nextSlots.filter((slot) => !selectedSet.has(slot))

    // 键盘 Enter 触发父级班次节点级联勾选时，走分组切换逻辑
    if (added.length > 1) {
      const addedShifts = new Set(
        added
          .map((slot) => slotOwnerMap.get(slot))
          .filter((item): item is ScanShift => Boolean(item)),
      )

      if (addedShifts.size === 1) {
        const [targetShift] = addedShifts
        scope.toggleShiftGroup(targetShift)
        return
      }
    }

    scope.setSlots(nextSlots)
  }

  const renderNode = ({
    node,
    expanded,
    hasChildren,
    checked,
    expand,
  }: TreeSelectRenderNodePayload) => {
    const groupMeta = groupMetaMap.get(node.value)

    if (groupMeta) {
      const selectedInGroup = groupMeta.slots.filter((slot) =>
        selectedSet.has(slot),
      ).length
      const allSelected =
        groupMeta.slots.length > 0 && selectedInGroup === groupMeta.slots.length
      const isIndeterminate = selectedInGroup > 0 && !allSelected

      return (
        <TreeGroupRow
          label={node.label}
          expanded={expanded}
          hasChildren={hasChildren}
          checked={allSelected}
          indeterminate={isIndeterminate}
          selectedCount={selectedInGroup}
          totalCount={groupMeta.slots.length}
          onExpand={expand}
          onToggleGroup={() => scope.toggleShiftGroup(groupMeta.shift)}
        />
      )
    }

    return (
      <div className={classes.treeRow}>
        <CheckboxIndicator checked={checked} size="18px" />
        <Text span fz="xs" ff="monospace">
          {node.label}
        </Text>
      </div>
    )
  }

  const countText =
    slots.length > 0
      ? `${shift} ${slots.length}/${activeShiftTotal}`
      : `0/${activeShiftTotal}`

  const hasValue = slots.length > 0
  const isSearching = searchValue.length > 0
  const treeClassNames = getTreeSelectClassNames(hasValue, isSearching)

  return (
    <Field
      label="班次"
      icon={<SunMoon size={15} strokeWidth={1.75} />}
      count={countText}
    >
      <TreeSelect
        mode="checkbox"
        checkedStrategy="child"
        data={treeData}
        value={slots}
        onChange={handleTreeChange}
        expandedValues={expandedValues}
        onExpandedChange={setExpandedValues}
        onDropdownOpen={handleDropdownOpen}
        searchable
        searchValue={searchValue}
        onSearchChange={setSearchValue}
        clearable
        clearSearchOnChange={false}
        maxDropdownHeight={320}
        classNames={treeClassNames}
        renderPill={({ node }) => (
          <Pill className={classes.treePill}>{node.label}</Pill>
        )}
        renderNode={renderNode}
        placeholder={!hasValue ? '选择班次与时段，支持搜索' : undefined}
        nothingFoundMessage="没有匹配的班次或时段"
        chevronAriaLabels={{ expand: '展开', collapse: '收起' }}
        aria-label="选择班次与时段"
      />
    </Field>
  )
}

export default ShiftSlotPicker
