import { useMemo } from 'react'
import { Building2, RefreshCw } from 'lucide-react'
import {
  ActionIcon,
  Badge,
  Box,
  Pill,
  Text,
  Tooltip,
  TreeSelect,
} from '@mantine/core'
import type { TreeNodeData, TreeSelectRenderNodePayload } from '@mantine/core'

import { Field } from '@/components/field'
import {
  TreeGroupRow,
  TreeLeafRow,
  treeSelectClasses,
  useTreeSelectCapacity,
  useTreeSelectState,
} from '@/components/tree-select'
import { useSettingsStore } from '@/features/settings'
import { useToast } from '@/hooks/useToast'
import type { Plant, ScanCategory } from '@shared/ipc'
import { plantLabel } from '@shared/ipc'
import { SCAN_CATEGORY_META } from '@shared/scanCategories'

import { formatMachineName } from '../machineDisplay'
import { ensureCategoryNetwork } from '../networkGuardStore'
import { scanScopeOf } from '../scanScope'
import type { AoiSideGroup, PickableMachine } from './plant-machine-model'
import {
  AOI_SIDE_GROUP_LABEL,
  AOI_SIDE_GROUP_ORDER,
  aoiSideGroupOfKey,
  aoiSideGroupOfName,
  isLxMachine,
  machinePath,
} from './plant-machine-model'

const PLANT_NODE_PREFIX = 'plant:'
const SIDE_NODE_PREFIX = 'side:'

const plantNodeValue = (plant: Plant): string => `${PLANT_NODE_PREFIX}${plant}`
const sideNodeValue = (plant: Plant, side: AoiSideGroup): string =>
  `${SIDE_NODE_PREFIX}${plant}::${side}`

interface GroupMeta {
  kind: 'plant' | 'side'
  plant: Plant
  side?: AoiSideGroup
  total: number
  nonLxKeys: string[]
  allKeys: string[]
}

interface PlantMachinePickerProps {
  category: ScanCategory
}

/**
 * Plant Machine Picker（厂区 TreeSelect 选择器）。
 *
 * - EL / 力禧特 EL / 利珀 PL：两级树（厂区 > 机台），单厂区互斥、跨厂区自动切换
 * - 森标 AOI：三级树（厂区 > 检测面 > 机台），单厂区互斥、同厂区内允许正检/背检自由混选
 * - 勾选父级复选节点自动排除 LX 机台，取消勾选时清空该分组全部（含 LX）
 */
const PlantMachinePicker = ({ category }: PlantMachinePickerProps) => {
  const { showToast } = useToast()
  const scope = scanScopeOf(category)
  const meta = SCAN_CATEGORY_META[category]

  const settings = useSettingsStore((state) => state.settings)
  const saving = useSettingsStore((state) => state.saving)
  const refreshEntry = useSettingsStore((state) => state.refreshEntry)

  const { plant, selectedMachines } = scope.useSlice((state) => ({
    plant: state.plant,
    selectedMachines: state.selectedMachines,
  }))

  const { configured, activeMachines, plants, activeGroupTotal } =
    scope.projectMachines(settings)

  const hasValue = selectedMachines.length > 0
  const {
    expandedValues,
    setExpandedValues,
    searchValue,
    setSearchValue,
    treeClassNames,
  } = useTreeSelectState(hasValue)

  const selectedSet = useMemo(
    () => new Set(selectedMachines),
    [selectedMachines],
  )
  const selectedLabels = useMemo(
    () =>
      selectedMachines.map((m) =>
        formatMachineName(category, m.split('/').pop() ?? m),
      ),
    [category, selectedMachines],
  )
  const { containerRef, maxDisplayedValues, hasOverflow } =
    useTreeSelectCapacity(selectedLabels)

  const { treeData, groupMetaMap, machineMap } = useMemo(() => {
    const groups = new Map<string, GroupMeta>()
    const machines = new Map<string, PickableMachine>()

    for (const machine of activeMachines) {
      machines.set(machine.key, machine)
    }

    const data: TreeNodeData[] = plants.map((plantItem) => {
      const pVal = plantNodeValue(plantItem.value)

      const inPlant = activeMachines.filter(
        (item) => item.plant === plantItem.value,
      )

      groups.set(pVal, {
        kind: 'plant',
        plant: plantItem.value,
        total: inPlant.length,
        nonLxKeys: inPlant
          .filter((item) => !isLxMachine(item.name))
          .map((item) => item.key),
        allKeys: inPlant.map((item) => item.key),
      })

      if (meta.hasSideFilter) {
        const sideChildren: TreeNodeData[] = []

        for (const sideGroup of AOI_SIDE_GROUP_ORDER) {
          const inSide = inPlant.filter(
            (item) => aoiSideGroupOfName(item.name) === sideGroup,
          )
          if (inSide.length === 0) continue

          const sVal = sideNodeValue(plantItem.value, sideGroup)

          groups.set(sVal, {
            kind: 'side',
            plant: plantItem.value,
            side: sideGroup,
            total: inSide.length,
            nonLxKeys: inSide
              .filter((item) => !isLxMachine(item.name))
              .map((item) => item.key),
            allKeys: inSide.map((item) => item.key),
          })

          sideChildren.push({
            value: sVal,
            label: AOI_SIDE_GROUP_LABEL[sideGroup],
            children: inSide.map((machine) => ({
              value: machine.key,
              label: formatMachineName(category, machine.name),
            })),
          })
        }

        return {
          value: pVal,
          label: plantItem.label,
          children: sideChildren,
        }
      }

      return {
        value: pVal,
        label: plantItem.label,
        children: inPlant.map((machine) => ({
          value: machine.key,
          label: formatMachineName(category, machine.name),
        })),
      }
    })

    return {
      treeData: data,
      groupMetaMap: groups,
      machineMap: machines,
    }
  }, [activeMachines, category, plants, meta.hasSideFilter])

  const handleDropdownOpen = () => {
    if (selectedMachines.length === 0 || !plant) {
      setExpandedValues([])
      return
    }

    const nextExpanded = [plantNodeValue(plant)]

    if (meta.hasSideFilter) {
      for (const sideGroup of AOI_SIDE_GROUP_ORDER) {
        const sideVal = sideNodeValue(plant, sideGroup)
        const sideMeta = groupMetaMap.get(sideVal)
        if (sideMeta?.allKeys.some((key) => selectedSet.has(key))) {
          nextExpanded.push(sideVal)
        }
      }
    }

    setExpandedValues(nextExpanded)
  }

  const handleTreeChange = (nextKeys: string[]) => {
    const added = nextKeys.filter((key) => !selectedSet.has(key))

    // 键盘 Enter 触发父级节点级联勾选时，兜底走分组切换逻辑并排除 LX
    if (added.length > 1) {
      const addedMachines = added
        .map((key) => machineMap.get(key))
        .filter((item): item is PickableMachine => Boolean(item))
      const addedPlants = new Set(addedMachines.map((item) => item.plant))

      if (addedPlants.size === 1) {
        const [targetPlant] = addedPlants

        if (meta.hasSideFilter) {
          const addedSides = new Set(
            addedMachines.map((item) => aoiSideGroupOfKey(item.key)),
          )
          if (addedSides.size === 1) {
            const [targetSide] = addedSides
            scope.toggleMachineGroup(targetPlant, settings, targetSide)
            return
          }
        }

        scope.toggleMachineGroup(targetPlant, settings)
        return
      }
    }

    scope.setSelectedMachines(nextKeys)
  }

  const handleRefresh = async () => {
    if (category !== 'aoi' && !(await ensureCategoryNetwork(category))) return
    const result = await refreshEntry(category)
    if (!result) return

    if (category === 'el') {
      showToast(
        '机台已重新识别',
        result.settings.categories.el.entryRoot ?? '',
        'info',
      )
      return
    }

    const parts: string[] = []
    if (result.added) parts.push(`${result.added} 台新增`)
    if (result.removed) parts.push(`${result.removed} 台已从入口移除`)
    if (result.relocated) parts.push(`${result.relocated} 台位置已更新`)

    showToast('机台识别完成', parts.join('，') || '机台列表无变化', 'info')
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
      const selectedInGroup = groupMeta.allKeys.filter((key) =>
        selectedSet.has(key),
      ).length
      const allNonLxSelected =
        groupMeta.nonLxKeys.length > 0
          ? groupMeta.nonLxKeys.every((key) => selectedSet.has(key))
          : selectedInGroup > 0
      const isIndeterminate = selectedInGroup > 0 && !allNonLxSelected

      return (
        <TreeGroupRow
          label={node.label}
          expanded={expanded}
          hasChildren={hasChildren}
          checked={allNonLxSelected}
          indeterminate={isIndeterminate}
          selectedCount={selectedInGroup}
          totalCount={groupMeta.total}
          onExpand={expand}
          onToggleGroup={() =>
            scope.toggleMachineGroup(groupMeta.plant, settings, groupMeta.side)
          }
        />
      )
    }

    const machine = machineMap.get(node.value)
    const path = machine ? machinePath(machine) : ''
    const isLx = machine ? isLxMachine(machine.name) : false

    const leafContent = (
      <TreeLeafRow
        label={node.label}
        checked={checked}
        mono
        rightSection={
          isLx ? (
            <Badge size="xs" variant="light" color="gray" ml="auto">
              LX
            </Badge>
          ) : null
        }
      />
    )

    if (!path) return leafContent

    return (
      <Tooltip label={path} openDelay={350} position="right" withArrow>
        {leafContent}
      </Tooltip>
    )
  }

  const countText =
    selectedMachines.length > 0 && plant
      ? `${plantLabel(plant)} ${selectedMachines.length}/${activeGroupTotal}`
      : `0/${activeGroupTotal}`

  if (!configured || activeMachines.length === 0) {
    return (
      <Field label="厂区" icon={<Building2 size={15} strokeWidth={1.75} />}>
        <Text fz="sm" c="dimmed">
          {configured ? meta.emptyMachinesText : meta.unconfiguredText}
        </Text>
      </Field>
    )
  }

  return (
    <Field
      label="厂区"
      icon={<Building2 size={15} strokeWidth={1.75} />}
      count={countText}
      actions={
        <Tooltip label={meta.refreshLabel}>
          <ActionIcon
            type="button"
            variant="light"
            color="gray"
            size="md"
            aria-label={meta.refreshLabel}
            loading={saving}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={14} strokeWidth={1.75} />
          </ActionIcon>
        </Tooltip>
      }
    >
      <Tooltip
        label={selectedLabels.join('、')}
        disabled={!hasOverflow}
        multiline
        maw={320}
      >
        <Box ref={containerRef}>
          <TreeSelect
            mode="checkbox"
            checkedStrategy="child"
            data={treeData}
            value={selectedMachines}
            onChange={handleTreeChange}
            expandedValues={expandedValues}
            onExpandedChange={setExpandedValues}
            onDropdownOpen={handleDropdownOpen}
            searchable
            searchValue={searchValue}
            onSearchChange={setSearchValue}
            clearable
            clearSearchOnChange={false}
            maxDropdownHeight={260}
            maxDisplayedValues={maxDisplayedValues}
            classNames={treeClassNames}
            renderPill={({ node }) => (
              <Pill className={treeSelectClasses.treePill}>{node.label}</Pill>
            )}
            renderNode={renderNode}
            placeholder={!hasValue ? meta.searchPlaceholder : undefined}
            nothingFoundMessage="没有匹配的厂区或机台"
            chevronAriaLabels={{ expand: '展开', collapse: '收起' }}
            aria-label="选择厂区与机台"
          />
        </Box>
      </Tooltip>
    </Field>
  )
}

export default PlantMachinePicker
