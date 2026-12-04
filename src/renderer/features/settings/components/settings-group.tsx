import type { ReactNode } from 'react'
import { Box, Title } from '@mantine/core'

import { Panel } from '@/components/panel'
import classes from './settings-row.module.css'

interface SettingsGroupProps {
  /** 深链滚动锚点，如 update */
  id?: string
  title: ReactNode
  children: ReactNode
}

/**
 * 设置页分区：标题在卡片外，卡片内是连续的行。
 */
export const SettingsGroup = ({ id, title, children }: SettingsGroupProps) => (
  <Box id={id} style={{ scrollMarginTop: 'var(--mantine-spacing-md)' }}>
    <Title order={4} fw={600} mb="xs">
      {title}
    </Title>
    <Panel className={classes.group}>{children}</Panel>
  </Box>
)
