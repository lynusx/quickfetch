import type {
  ComponentPropsWithoutRef,
  MouseEvent,
  ReactNode,
  Ref,
} from 'react'
import { ChevronRight } from 'lucide-react'
import { Box, CheckboxIndicator, Text, UnstyledButton } from '@mantine/core'

import classes from './tree-select.module.css'

interface TreeLeafRowProps extends ComponentPropsWithoutRef<'div'> {
  ref?: Ref<HTMLDivElement>
  label: ReactNode
  checked: boolean
  /** 机台/时段等编码类节点使用等宽小字号 */
  mono?: boolean
  rightSection?: ReactNode
}

/**
 * TreeSelect 叶子节点行：统一复选框、截断文本与右侧附加徽章布局。
 * 透传 ref 与 DOM 事件，确保外层 Tooltip 悬停触发正常生效。
 */
export const TreeLeafRow = ({
  ref,
  label,
  checked,
  mono = false,
  rightSection,
  className,
  ...rest
}: TreeLeafRowProps) => (
  <Box
    ref={ref}
    className={className ? `${classes.treeRow} ${className}` : classes.treeRow}
    {...rest}
  >
    <CheckboxIndicator checked={checked} size="18px" />
    <Text
      span
      fz={mono ? 'xs' : 'sm'}
      ff={mono ? 'monospace' : undefined}
      truncate
      style={mono ? undefined : { flex: 1, minWidth: 0 }}
    >
      {label}
    </Text>
    {rightSection}
  </Box>
)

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
    <Box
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
    </Box>
  )
}
