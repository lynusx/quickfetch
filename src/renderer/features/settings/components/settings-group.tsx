import { Children, Fragment } from 'react'
import type { ReactNode } from 'react'
import { Box, Divider, Title } from '@mantine/core'

import { Panel } from '@/components/panel'

interface SettingsGroupProps {
  /** 深链滚动锚点，如 update */
  id?: string
  title: ReactNode
  children: ReactNode
}

/**
 * 设置页分区：标题在卡片外，卡片内是连续的行。
 */
export const SettingsGroup = ({ id, title, children }: SettingsGroupProps) => {
  const items = Children.toArray(children)

  return (
    <Box id={id} style={{ scrollMarginTop: 'var(--mantine-spacing-md)' }}>
      <Title order={4} fw={600} mb="xs">
        {title}
      </Title>
      <Panel>
        {items.map((child, index) => (
          <Fragment key={index}>
            {index > 0 ? <Divider /> : null}
            {child}
          </Fragment>
        ))}
      </Panel>
    </Box>
  )
}
