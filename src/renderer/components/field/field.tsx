import type { ReactNode } from 'react'
import { Group, Stack, Text } from '@mantine/core'

interface FieldProps {
  label: ReactNode
  icon?: ReactNode
  /** 已选 / 总数，跟在标题后面 */
  count?: ReactNode
  /** 右侧的「全选 / 清空 / 编辑」等轻操作 */
  actions?: ReactNode
  hint?: ReactNode
  children: ReactNode
}

/** 表单字段的统一标题行：标题 + 计数 + 右侧操作 */
export const Field = ({
  label,
  icon,
  count,
  actions,
  hint,
  children,
}: FieldProps) => (
  <Stack gap="xs">
    <Group justify="space-between" gap="sm" wrap="wrap" mih={30}>
      <Group gap="xs" miw={0}>
        {icon ? (
          <Group component="span" c="dimmed" lh={1}>
            {icon}
          </Group>
        ) : null}
        <Text fz="sm" fw={500}>
          {label}
        </Text>
        {count != null ? (
          <Text fz="sm" fw={500} c="dimmed" className="tabular">
            {count}
          </Text>
        ) : null}
      </Group>
      {actions ? (
        <Group gap="xs" wrap="wrap" style={{ flexShrink: 0 }}>
          {actions}
        </Group>
      ) : null}
    </Group>
    {children}
    {hint ? (
      <Text fz="xs" c="dimmed">
        {hint}
      </Text>
    ) : null}
  </Stack>
)
