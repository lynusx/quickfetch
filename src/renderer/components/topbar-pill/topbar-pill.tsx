import { useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import {
  Button,
  Loader,
  Menu,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core'
import type { MantineColor } from '@mantine/core'

import classes from './topbar-pill.module.css'

export interface TopbarPillMenuItem {
  key: string
  label: ReactNode
  icon?: ReactNode
  color?: MantineColor
  onClick: () => void
}

export interface TopbarPillMenuConfig {
  ariaLabel: string
  tooltip?: ReactNode
  items: TopbarPillMenuItem[]
}

export interface TopbarPillProps {
  /** 左侧常态图标（loading 时自动切换为 13px Loader） */
  icon: ReactNode
  /** 胶囊内单行省略展示的文本 */
  label: string
  /** 完整路径或文件名；传入且处于可操作常态时，Hover Tooltip 首行展示全文、次行展示操作提示 */
  fullText?: string
  /** 常态操作提示（如「点击更换入口目录」「点击选择新文件」） */
  actionHint: string
  /** 是否使用等宽字体渲染路径文本 */
  monospace?: boolean
  /** 加载/处理中状态 */
  loading?: boolean
  /** 加载态 Hover Tooltip 文案 */
  loadingHint?: string
  /** 业务锁定禁用态 */
  disabled?: boolean
  /** 禁用原因（优先展示在主胶囊与分段菜单的 Hover/Focus Tooltip 中） */
  disabledReason?: string | null
  /** 右侧同胶囊分段下拉菜单（如「刷新识别 / 清空入口目录」） */
  menu?: TopbarPillMenuConfig
  onClick: () => void
}

/**
 * 一体化顶栏中段胶囊触发器：
 * - 常态调浅为 `dimmed` 不与左侧标题争抢视觉焦点，悬停/聚焦恢复正文色；
 * - 使用 Mantine 原生 `data-disabled` + `aria-disabled` 保留单一 `<button>` 节点，
 *   兼顾禁用原因 Tooltip、键盘 `:focus-visible` 可见焦点环与 `Button.Group` 直系层级；
 * - 分段菜单采用 `Tooltip > Menu.Target > Button`，完整保留菜单 ARIA 与键盘方向键展开。
 */
export const TopbarPill = ({
  icon,
  label,
  fullText,
  actionHint,
  monospace = false,
  loading = false,
  loadingHint,
  disabled = false,
  disabledReason,
  menu,
  onClick,
}: TopbarPillProps) => {
  const [menuOpened, setMenuOpened] = useState(false)
  const isDisabled = disabled || loading
  const hasMenu = Boolean(menu && menu.items.length > 0)

  const lockTooltip =
    disabled && disabledReason
      ? disabledReason
      : loading
        ? (loadingHint ?? actionHint)
        : null

  const hasStructuredTooltip = !isDisabled && Boolean(fullText)
  const mainTooltipLabel: ReactNode = isDisabled ? (
    lockTooltip ?? actionHint
  ) : fullText ? (
    <Stack gap={2}>
      <Text
        fz="xs"
        ff={monospace ? 'monospace' : undefined}
        className={classes.tooltipFullText}
      >
        {fullText}
      </Text>
      <Text fz="xs" className={classes.tooltipHint}>
        {actionHint}
      </Text>
    </Stack>
  ) : (
    actionHint
  )

  const handleMainClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (isDisabled) {
      event.preventDefault()
      return
    }
    onClick()
  }

  const mainButton = (
    <Tooltip
      label={mainTooltipLabel}
      multiline={hasStructuredTooltip}
      maw={hasStructuredTooltip ? 480 : undefined}
    >
      <Button
        type="button"
        variant="default"
        size="xs"
        radius="xl"
        data-disabled={isDisabled || undefined}
        data-with-menu={hasMenu ? 'true' : undefined}
        aria-disabled={isDisabled || undefined}
        onClick={handleMainClick}
        leftSection={loading ? <Loader size={13} /> : icon}
        classNames={{
          root: classes.mainButton,
          inner: classes.mainButtonInner,
          label: classes.mainButtonLabel,
        }}
      >
        <Text
          component="span"
          fz="xs"
          ff={monospace ? 'monospace' : undefined}
          truncate
        >
          {label}
        </Text>
      </Button>
    </Tooltip>
  )

  if (!menu || menu.items.length === 0) {
    return mainButton
  }

  const activeMenuOpened = !isDisabled && menuOpened
  const menuTooltipLabel =
    lockTooltip ?? menu.tooltip ?? '更多操作'

  return (
    <Button.Group className={classes.group}>
      {mainButton}
      <Menu
        opened={activeMenuOpened}
        onChange={setMenuOpened}
        position="bottom-end"
        shadow="md"
        withinPortal
        disabled={isDisabled}
      >
        <Tooltip label={menuTooltipLabel} disabled={activeMenuOpened}>
          <Menu.Target>
            <Button
              type="button"
              variant="default"
              size="xs"
              radius="xl"
              px={8}
              data-disabled={isDisabled || undefined}
              aria-disabled={isDisabled || undefined}
              aria-label={menu.ariaLabel}
              className={classes.menuTrigger}
              onClick={
                isDisabled
                  ? (event) => {
                      event.preventDefault()
                      event.stopPropagation()
                    }
                  : undefined
              }
            >
              <ChevronDown size={13} strokeWidth={1.75} />
            </Button>
          </Menu.Target>
        </Tooltip>

        <Menu.Dropdown>
          {menu.items.map((item) => (
            <Menu.Item
              key={item.key}
              color={item.color}
              leftSection={item.icon}
              disabled={isDisabled}
              onClick={item.onClick}
            >
              {item.label}
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
    </Button.Group>
  )
}
