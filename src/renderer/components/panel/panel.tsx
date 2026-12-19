import { createContext, useContext } from 'react'
import type { ComponentPropsWithRef, ReactNode } from 'react'
import {
  Box,
  Group,
  Paper,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core'
import type { BoxProps, PaperProps } from '@mantine/core'

export type PanelVariant = 'card' | 'flat'

const PanelVariantContext = createContext<PanelVariant>('card')

export type PanelProps = PaperProps &
  Omit<ComponentPropsWithRef<'div'>, keyof PaperProps> & {
    /**
     * - `card`（默认）：带轻量 1px 边框的卡片形态（设置页分组）；
     * - `flat`：透明无边框无阴影的扁平分段，归零外围内边距并保留 Header/Body 间 `sm` 间距。
     */
    variant?: PanelVariant
  }

/**
 * 面板外壳（双形态：默认带 1px 边框卡片态 + `variant="flat"` 扁平分段态）。
 */
export const Panel = ({
  children,
  variant = 'card',
  withBorder,
  shadow,
  bg,
  bd,
  radius,
  ...props
}: PanelProps) => {
  const isFlat = variant === 'flat'

  return (
    <PanelVariantContext.Provider value={variant}>
      <Paper
        withBorder={withBorder ?? !isFlat}
        shadow={shadow ?? (isFlat ? 'none' : undefined)}
        bg={bg ?? (isFlat ? 'transparent' : undefined)}
        bd={bd ?? (isFlat ? 'none' : undefined)}
        radius={radius ?? (isFlat ? 0 : undefined)}
        {...props}
      >
        {children}
      </Paper>
    </PanelVariantContext.Provider>
  )
}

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
}: PanelHeaderProps) => {
  const variant = useContext(PanelVariantContext)
  const isFlat = variant === 'flat'

  return (
    <Group
      align={description ? 'flex-start' : 'center'}
      justify="space-between"
      gap="md"
      wrap="nowrap"
      pt={isFlat ? 0 : 'md'}
      px={isFlat ? 0 : 'md'}
      pb={isFlat ? 0 : pb}
    >
      <Stack gap={2} miw={0} style={{ flex: '1 1 0' }}>
        <Group gap="xs" wrap="nowrap" miw={0}>
          {icon ? (
            <ThemeIcon
              variant="light"
              size="sm"
              radius="sm"
              style={{ flexShrink: 0 }}
            >
              {icon}
            </ThemeIcon>
          ) : null}
          <Title order={4} fw={600} style={{ flex: '1 1 0', minWidth: 0 }}>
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
}

export type PanelBodyProps = BoxProps & {
  children: ReactNode
}

export const PanelBody = ({ children, p, ...props }: PanelBodyProps) => {
  const variant = useContext(PanelVariantContext)
  const isFlat = variant === 'flat'

  return (
    <Box
      p={p ?? (isFlat ? undefined : 'md')}
      pt={isFlat && p === undefined ? 'sm' : undefined}
      pb={isFlat && p === undefined ? 0 : undefined}
      px={isFlat && p === undefined ? 0 : undefined}
      {...props}
    >
      {children}
    </Box>
  )
}
