import type { ComponentPropsWithRef, ReactNode } from 'react'
import { Box, Group, Paper, Stack, Text, ThemeIcon, Title } from '@mantine/core'
import type { BoxProps, PaperProps } from '@mantine/core'

export type PanelProps = PaperProps &
  Omit<ComponentPropsWithRef<'div'>, keyof PaperProps>

/**
 * 面板外壳（基于 Mantine Paper withBorder，透传 ref 与样式属性）。
 */
export const Panel = ({
  children,
  withBorder = true,
  radius = 'md',
  ...props
}: PanelProps) => (
  <Paper withBorder={withBorder} radius={radius} {...props}>
    {children}
  </Paper>
)

interface PanelHeaderProps {
  title: ReactNode
  description?: ReactNode
  icon?: ReactNode
  actions?: ReactNode
  pb?: BoxProps['pb']
}

export const PanelHeader = ({
  title,
  description,
  icon,
  actions,
  pb,
}: PanelHeaderProps) => (
  <Group
    align="flex-start"
    justify="space-between"
    gap="md"
    pt="md"
    px="md"
    pb={pb}
  >
    <Stack gap={2} miw={0}>
      <Group gap="xs" wrap="nowrap">
        {icon ? (
          <ThemeIcon variant="light" size="sm" radius="sm">
            {icon}
          </ThemeIcon>
        ) : null}
        <Title order={4} fw={600}>
          {title}
        </Title>
      </Group>
      {description ? (
        <Text fz="xs" c="dimmed">
          {description}
        </Text>
      ) : null}
    </Stack>
    {actions ? (
      <Group gap="xs" style={{ flexShrink: 0 }}>
        {actions}
      </Group>
    ) : null}
  </Group>
)

export type PanelBodyProps = BoxProps & {
  children: ReactNode
}

export const PanelBody = ({ children, p = 'md', ...props }: PanelBodyProps) => (
  <Box p={p} {...props}>
    {children}
  </Box>
)
