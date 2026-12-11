import { useMemo, useState } from 'react'
import { Layers, Pencil, Plus } from 'lucide-react'
import {
  ActionIcon,
  Autocomplete,
  Box,
  Button,
  Collapse,
  Group,
  Modal,
  Pill,
  Stack,
  Text,
  TextInput,
  Tooltip,
  TreeSelect,
} from '@mantine/core'
import type { TreeNodeData, TreeSelectRenderNodePayload } from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'

import { Field } from '@/components/field'
import { HelpTip } from '@/components/help-tip/help-tip'
import {
  TreeGroupRow,
  TreeLeafRow,
  treeSelectClasses,
  useTreeSelectCapacity,
  useTreeSelectState,
} from '@/components/tree-select'
import { useSettingsStore } from '@/features/settings/settingsStore'
import type { ScanCategory } from '@shared/ipc'
import { SCAN_CATEGORY_META } from '@shared/scanCategories'

import { scanScopeOf } from '../scanScope'
import classes from '../scan.module.css'

const ALL_TYPES_NODE = 'group:all-types'
const TYPE_GROUP_PREFIX = 'type-group:'
const EMPTY_CATALOG: string[] = []
const EMPTY_TYPE_GROUPS: Record<string, string> = {}

const typeGroupNodeValue = (group: string): string =>
  `${TYPE_GROUP_PREFIX}${group}`

interface TypeGroupBucket {
  name: string
  nodeValue: string
  types: string[]
}

interface TypePickerProps {
  category: ScanCategory
}

/**
 * Type Picker（类型 TreeSelect 选择器）。
 *
 * - 顶层「全部类型」父节点下挂各分组节点（可展开、整组勾选）与未分组类型（视为单独分组）
 * - 右上角保留编辑图标按钮，弹窗维护类型清单与可选分组
 */
const TypePicker = ({ category }: TypePickerProps) => {
  const scope = scanScopeOf(category)
  const meta = SCAN_CATEGORY_META[category]

  const catalog = useSettingsStore(
    (state) =>
      state.settings?.categories[category].typeCatalog ?? EMPTY_CATALOG,
  )
  const typeGroups = useSettingsStore(
    (state) =>
      state.settings?.categories[category].typeGroups ?? EMPTY_TYPE_GROUPS,
  )
  const addType = useSettingsStore((state) => state.addType)
  const removeType = useSettingsStore((state) => state.removeType)
  const setTypeGroup = useSettingsStore((state) => state.setTypeGroup)

  const selectedTypes = scope.useSlice((state) => state.types)

  const hasValue = selectedTypes.length > 0
  const {
    expandedValues,
    setExpandedValues,
    searchValue,
    setSearchValue,
    treeClassNames,
  } = useTreeSelectState(hasValue)
  const { containerRef, maxDisplayedValues, hasOverflow } =
    useTreeSelectCapacity(selectedTypes)
  const [editOpen, { open: openEditModal, close: closeEdit }] =
    useDisclosure(false)
  const [newType, setNewType] = useState('')
  const [newGroup, setNewGroup] = useState('')
  const [editingType, setEditingType] = useState<string | null>(null)
  const [editingGroup, setEditingGroup] = useState('')

  const trimmedNewType = newType.trim()
  const isDuplicateType =
    trimmedNewType.length > 0 && catalog.includes(trimmedNewType)

  const selectedSet = useMemo(() => new Set(selectedTypes), [selectedTypes])

  const {
    treeData,
    groupMetaMap,
    existingGroups,
    namedGroups,
    ungroupedTypes,
  } = useMemo(() => {
    const groupsByName = new Map<string, TypeGroupBucket>()
    const groupMeta = new Map<string, TypeGroupBucket>()
    const orderedGroups: TypeGroupBucket[] = []
    const standalone: string[] = []
    const topEntries: Array<
      | { kind: 'group'; bucket: TypeGroupBucket }
      | { kind: 'leaf'; type: string }
    > = []

    for (const type of catalog) {
      const groupName = typeGroups[type]?.trim() ?? ''
      if (groupName) {
        let bucket = groupsByName.get(groupName)
        if (!bucket) {
          bucket = {
            name: groupName,
            nodeValue: typeGroupNodeValue(groupName),
            types: [],
          }
          groupsByName.set(groupName, bucket)
          groupMeta.set(bucket.nodeValue, bucket)
          orderedGroups.push(bucket)
          topEntries.push({ kind: 'group', bucket })
        }
        bucket.types.push(type)
      } else {
        standalone.push(type)
        topEntries.push({ kind: 'leaf', type })
      }
    }

    const data: TreeNodeData[] =
      catalog.length === 0
        ? []
        : [
            {
              value: ALL_TYPES_NODE,
              label: '全部类型',
              children: topEntries.map((entry) =>
                entry.kind === 'group'
                  ? {
                      value: entry.bucket.nodeValue,
                      label: entry.bucket.name,
                      children: entry.bucket.types.map((type) => ({
                        value: type,
                        label: type,
                      })),
                    }
                  : {
                      value: entry.type,
                      label: entry.type,
                    },
              ),
            },
          ]

    return {
      treeData: data,
      groupMetaMap: groupMeta,
      existingGroups: orderedGroups.map((item) => item.name),
      namedGroups: orderedGroups,
      ungroupedTypes: standalone,
    }
  }, [catalog, typeGroups])

  const handleDropdownOpen = () => {
    if (catalog.length === 0) {
      setExpandedValues([])
      return
    }

    const nextExpanded = [ALL_TYPES_NODE]

    for (const group of namedGroups) {
      if (group.types.some((type) => selectedSet.has(type))) {
        nextExpanded.push(group.nodeValue)
      }
    }

    setExpandedValues(nextExpanded)
  }

  const handleTreeChange = (nextTypes: string[]) => {
    const picked = new Set(nextTypes)
    const ordered = catalog.filter((type) => picked.has(type))
    scope.setTypes(ordered)
  }

  const toggleGroupTypes = (groupTypes: readonly string[]) => {
    const allSelected =
      groupTypes.length > 0 && groupTypes.every((type) => selectedSet.has(type))
    const nextSet = new Set(selectedTypes)

    if (allSelected) {
      for (const type of groupTypes) nextSet.delete(type)
    } else {
      for (const type of groupTypes) nextSet.add(type)
    }

    scope.setTypes(catalog.filter((type) => nextSet.has(type)))
  }

  const closeEditModal = () => {
    closeEdit()
    setNewType('')
    setNewGroup('')
    setEditingType(null)
    setEditingGroup('')
  }

  const handleAddType = () => {
    if (!trimmedNewType || isDuplicateType) return

    const trimmedGroup = newGroup.trim()
    void addType(category, trimmedNewType, trimmedGroup || undefined)
    scope.addSelectedType(trimmedNewType)
    setNewType('')
  }

  const handleStartEditGroup = (type: string) => {
    if (editingType === type) {
      setEditingType(null)
      setEditingGroup('')
      return
    }
    setEditingType(type)
    setEditingGroup(typeGroups[type] ?? '')
  }

  const handleSaveEditGroup = () => {
    if (!editingType) return

    const trimmed = editingGroup.trim()
    void setTypeGroup(category, editingType, trimmed || null)
    setEditingType(null)
    setEditingGroup('')
  }

  const renderNode = ({
    node,
    expanded,
    hasChildren,
    checked,
    expand,
  }: TreeSelectRenderNodePayload) => {
    if (node.value === ALL_TYPES_NODE) {
      const selectedCount = catalog.filter((type) =>
        selectedSet.has(type),
      ).length
      const allSelected = catalog.length > 0 && selectedCount === catalog.length
      const isIndeterminate = selectedCount > 0 && !allSelected

      return (
        <TreeGroupRow
          label={node.label}
          expanded={expanded}
          hasChildren={hasChildren}
          checked={allSelected}
          indeterminate={isIndeterminate}
          selectedCount={selectedCount}
          totalCount={catalog.length}
          onExpand={expand}
          onToggleGroup={() => scope.toggleAllTypes(catalog)}
        />
      )
    }

    const groupBucket = groupMetaMap.get(node.value)
    if (groupBucket) {
      const selectedInGroup = groupBucket.types.filter((type) =>
        selectedSet.has(type),
      ).length
      const allSelected =
        groupBucket.types.length > 0 &&
        selectedInGroup === groupBucket.types.length
      const isIndeterminate = selectedInGroup > 0 && !allSelected

      return (
        <TreeGroupRow
          label={node.label}
          expanded={expanded}
          hasChildren={hasChildren}
          checked={allSelected}
          indeterminate={isIndeterminate}
          selectedCount={selectedInGroup}
          totalCount={groupBucket.types.length}
          onExpand={expand}
          onToggleGroup={() => toggleGroupTypes(groupBucket.types)}
        />
      )
    }

    return <TreeLeafRow label={node.label} checked={checked} />
  }

  const renderEditablePill = (type: string) => (
    <Tooltip
      key={type}
      label="点击调整分组"
      openDelay={400}
      disabled={editingType === type}
    >
      <Pill
        size="sm"
        withRemoveButton
        className={classes.editableTypePill}
        data-editing={editingType === type || undefined}
        onClick={() => handleStartEditGroup(type)}
        removeButtonProps={{
          'aria-label': `删除 ${type}`,
          onClick: (event) => {
            event.stopPropagation()
          },
        }}
        onRemove={() => {
          void removeType(category, type)
          scope.removeSelectedType(type)
          if (editingType === type) {
            setEditingType(null)
            setEditingGroup('')
          }
        }}
      >
        {type}
      </Pill>
    </Tooltip>
  )

  return (
    <>
      <Field
        label="类型"
        icon={<Layers size={15} strokeWidth={1.75} />}
        count={`${selectedTypes.length}/${catalog.length}`}
        actions={
          <Tooltip label="编辑类型">
            <ActionIcon
              type="button"
              variant="light"
              color="gray"
              size="md"
              aria-label="编辑类型"
              onClick={openEditModal}
            >
              <Pencil size={14} strokeWidth={1.75} />
            </ActionIcon>
          </Tooltip>
        }
      >
        <Tooltip
          label={selectedTypes.join('、')}
          disabled={!hasOverflow}
          multiline
          maw={320}
        >
          <Box ref={containerRef}>
            <TreeSelect
              mode="checkbox"
              checkedStrategy="child"
              data={treeData}
              value={selectedTypes}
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
              placeholder={
                !hasValue
                  ? catalog.length > 0
                    ? '选择类型，支持搜索'
                    : `点右上角添加（如 ${meta.typeExample}）`
                  : undefined
              }
              nothingFoundMessage={
                catalog.length > 0
                  ? '没有匹配的类型'
                  : '还没有类型，点右上角编辑添加'
              }
              chevronAriaLabels={{ expand: '展开', collapse: '收起' }}
              aria-label="选择类型"
            />
          </Box>
        </Tooltip>
      </Field>

      <Modal
        opened={editOpen}
        onClose={closeEditModal}
        title={
          <Group gap="xs" wrap="nowrap">
            <Text fw={600} fz="md">
              编辑类型
            </Text>
            <HelpTip title="编辑类型">
              类型名需与目录名完全一致；分组仅用于筛选归类，留空视为独立分组，点击已有类型可调整分组。
            </HelpTip>
          </Group>
        }
        size="md"
        centered
      >
        <Box mb="sm">
          {catalog.length ? (
            <Stack gap="xs">
              {namedGroups.map((group) => (
                <Stack key={group.name} gap={4}>
                  <Text fz="xs" fw={500} c="dimmed">
                    {group.name}
                  </Text>
                  <Pill.Group gap="xs">
                    {group.types.map(renderEditablePill)}
                  </Pill.Group>
                </Stack>
              ))}

              {ungroupedTypes.length > 0 ? (
                <Stack gap={4}>
                  {namedGroups.length > 0 ? (
                    <Text fz="xs" fw={500} c="dimmed">
                      独立分组
                    </Text>
                  ) : null}
                  <Pill.Group gap="xs">
                    {ungroupedTypes.map(renderEditablePill)}
                  </Pill.Group>
                </Stack>
              ) : null}
            </Stack>
          ) : (
            <Text fz="sm" c="dimmed">
              还没有类型，在下面输入后回车添加
            </Text>
          )}
        </Box>

        <Collapse expanded={Boolean(editingType)} keepMounted={false}>
          {editingType ? (
            <Box className={classes.typeGroupEditBox} mb="sm">
              <Text fz="xs" fw={500} mb={6}>
                调整「{editingType}」的分组
              </Text>
              <Group gap="xs" wrap="nowrap">
                <Autocomplete
                  key={editingType}
                  autoFocus
                  size="xs"
                  style={{ flex: 1 }}
                  placeholder="输入或选择分组，留空为独立分组"
                  aria-label={`调整 ${editingType} 的分组`}
                  data={existingGroups}
                  value={editingGroup}
                  onChange={setEditingGroup}
                  clearable
                  maxDropdownHeight={260}
                  comboboxProps={{ withinPortal: false }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      handleSaveEditGroup()
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      setEditingType(null)
                      setEditingGroup('')
                    }
                  }}
                />
                <Button type="button" size="xs" onClick={handleSaveEditGroup}>
                  保存
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="subtle"
                  color="gray"
                  onClick={() => {
                    setEditingType(null)
                    setEditingGroup('')
                  }}
                >
                  取消
                </Button>
              </Group>
            </Box>
          ) : null}
        </Collapse>

        <Stack gap={4}>
          <Group gap="xs" wrap="nowrap" align="flex-start">
            <TextInput
              style={{ flex: 1 }}
              placeholder={meta.typePlaceholder}
              aria-label="新增不良类型名称"
              value={newType}
              onChange={(event) => setNewType(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  handleAddType()
                }
              }}
            />
            <Autocomplete
              w={150}
              placeholder="分组（可选）"
              aria-label="类型分组（可选）"
              data={existingGroups}
              value={newGroup}
              onChange={setNewGroup}
              clearable
              maxDropdownHeight={260}
              comboboxProps={{ withinPortal: false }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  handleAddType()
                }
              }}
            />
            <ActionIcon
              type="button"
              size="input-sm"
              variant="light"
              aria-label="添加类型"
              disabled={!trimmedNewType || isDuplicateType}
              onClick={handleAddType}
            >
              <Plus size={16} strokeWidth={1.75} />
            </ActionIcon>
          </Group>
          {isDuplicateType ? (
            <Text fz="xs" c="yellow">
              该类型已存在
            </Text>
          ) : null}
        </Stack>

        <Group justify="flex-end" mt="md">
          <Button
            type="button"
            variant="light"
            color="gray"
            onClick={closeEditModal}
          >
            关闭
          </Button>
        </Group>
      </Modal>
    </>
  )
}

export default TypePicker
