import { Badge } from '@mantine/core'

import { useHasAvailableUpdate } from './updateStore'

/** 有新版本时在「设置」菜单项上显示轻量提示，不打断当前操作 */
export const UpdateBadge = () => {
  const hasUpdate = useHasAvailableUpdate()
  if (!hasUpdate) return null

  return (
    <Badge color="green" size="xs" variant="light" style={{ flexShrink: 0 }}>
      更新
    </Badge>
  )
}
