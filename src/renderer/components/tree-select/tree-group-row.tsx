import type { MouseEvent, ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { CheckboxIndicator, Text, UnstyledButton } from '@mantine/core'

import classes from './tree-select.module.css'

interface TreeGroupRowProps {
  label: ReactNode
  expanded: boolean
  hasChildren: boolean
  checked: boolean
  indeterminate: boolean
  selectedCount: number
  totalCount: number
  onExpand: (event: MouseEvent) => void
  onToggleGroup: () => void
}

/**
 * TreeSelect 父级分组行：统一展开按钮、三态复选框、标签与计数展示。
 */
export const TreeGroupRow = ({
  label,
  expanded,
  hasChildren,
  checked,
  indeterminate,
  selectedCount,
  totalCount,
  onExpand,
  onToggleGroup,
}: TreeGroupRowProps) => {
  const handleGroupClick = (event: MouseEvent) => {
    event.stopPropagation()
    event.preventDefault()
    onToggleGroup()
  }

  const handleMouseDown = (event: MouseEvent) => {
    event.preventDefault()
  }

  return (
    <div
      className={classes.treeRow}
      onClick={handleGroupClick}
      onMouseDown={handleMouseDown}
    >
      {hasChildren ? (
        <UnstyledButton
          type="button"
          className={classes.treeExpandBtn}
          data-expanded={expanded || undefined}
          tabIndex={-1}
          aria-label={expanded ? '收起' : '展开'}
          onClick={onExpand}
          onMouseDown={handleMouseDown}
        >
          <ChevronRight size={14} strokeWidth={1.75} />
        </UnstyledButton>
      ) : null}

      <CheckboxIndicator
        checked={checked || indeterminate}
        indeterminate={indeterminate}
        size="18px"
      />

      <Text span fz="sm" fw={500} truncate style={{ flex: 1, minWidth: 0 }}>
        {label}
      </Text>

      <Text span fz="xs" c="dimmed" className="tabular">
        {selectedCount > 0 ? `${selectedCount}/${totalCount}` : totalCount}
      </Text>
    </div>
  )
}
