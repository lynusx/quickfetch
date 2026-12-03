import { Badge, Transition } from '@mantine/core'

import { useHasAvailableUpdate } from './updateStore'

/** 有新版本时在「设置」菜单项上显示轻量提示，不打断当前操作 */
export const UpdateBadge = () => {
  const hasUpdate = useHasAvailableUpdate()

  return (
    <Transition mounted={hasUpdate} transition="fade" duration={180}>
      {(styles) => (
        <Badge
          color="green"
          size="xs"
          variant="light"
          style={{ ...styles, flexShrink: 0 }}
        >
          更新
        </Badge>
      )}
    </Transition>
  )
}
