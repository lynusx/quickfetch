import type { ReactNode } from 'react'
import { Box, Group, Text } from '@mantine/core'

import { HelpTip } from '@/components/help-tip/help-tip'

interface SettingsRowProps {
  label: string
  /** 名称下只放真实数据（路径、版本、时间），解释性文字走 help */
  description?: ReactNode
  /** 规则与原因；有值时在名称后显示 `?` 说明卡 */
  help?: ReactNode
  children?: ReactNode
  className?: string
  /** 控件区是否填满右半栏（如 Slider 行） */
  controlGrow?: boolean
}

interface SettingsLabelProps {
  label: string
  /** 规则与原因；有值时在名称后显示 `?` 说明卡 */
  help?: ReactNode
}

/** 设置项名称 + 说明卡入口；滑杆行等自定义行也复用它 */
export const SettingsLabel = ({ label, help }: SettingsLabelProps) => (
  <Group gap="xs" wrap="nowrap">
    <Text fz="sm" fw={500}>
      {label}
    </Text>
    {help ? <HelpTip title={label}>{help}</HelpTip> : null}
  </Group>
)

/**
 * 设置行：左侧标签（+ 说明卡入口），右侧控件。
 */
export const SettingsRow = ({
  label,
  description,
  help,
  children,
  className,
  controlGrow,
}: SettingsRowProps) => (
  <Group
    align="center"
    justify="space-between"
    gap="md"
    wrap="wrap"
    mih="var(--app-settings-row-min-height)"
    py="xs"
    px="md"
    className={className}
  >
    <Box miw={0} style={{ flex: '1 1 180px' }}>
      <SettingsLabel label={label} help={help} />
      {description ? (
        <Text fz="xs" c="dimmed" mt={2}>
          {description}
        </Text>
      ) : null}
    </Box>
    {children ? (
      <Group
        gap="xs"
        miw={0}
        maw="100%"
        style={{
          flex: controlGrow ? '1 1 240px' : '0 0 auto',
        }}
      >
        {children}
      </Group>
    ) : null}
  </Group>
)
