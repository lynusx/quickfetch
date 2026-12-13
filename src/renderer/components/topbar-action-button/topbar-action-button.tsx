import type { Ref } from 'react'
import { ActionIcon } from '@mantine/core'
import type { ActionIconProps, ElementProps } from '@mantine/core'

import classes from './topbar-action-button.module.css'

export interface TopbarActionButtonProps
  extends
    Omit<ActionIconProps, 'variant' | 'color' | 'radius' | 'size'>,
    ElementProps<'button', keyof ActionIconProps> {
  /** 是否处于展开/激活态（如关联 Drawer 已打开） */
  active?: boolean
  /** 是否为关联顶栏抽屉的切换开关（纯 Drawer 展开期间豁免顶栏指针锁定以支持再次点击关闭） */
  drawerToggle?: boolean
  ref?: Ref<HTMLButtonElement>
}

/**
 * 顶栏右侧纯图标操作按钮：36 × 32 DIP 轻量化热区，与右侧 Windows 窗口控制按钮保持视觉协调。
 * 禁用态统一转译为 Mantine `data-disabled` + `aria-disabled`，保留单按钮 Tooltip 与可见键盘焦点环。
 */
export const TopbarActionButton = ({
  active = false,
  drawerToggle = false,
  disabled,
  loading,
  onClick,
  className,
  type = 'button',
  ref,
  ...rest
}: TopbarActionButtonProps) => {
  const isSoftDisabled = Boolean(disabled) && !loading

  return (
    <ActionIcon
      ref={ref}
      type={type}
      loading={loading}
      data-disabled={isSoftDisabled || undefined}
      aria-disabled={disabled || loading || undefined}
      aria-pressed={drawerToggle ? active : rest['aria-pressed']}
      data-topbar-drawer-toggle={drawerToggle ? 'true' : undefined}
      variant={active ? 'light' : 'subtle'}
      color={active ? undefined : 'gray'}
      radius="sm"
      className={className ? `${classes.button} ${className}` : classes.button}
      onClick={(event) => {
        if (disabled || loading) {
          event.preventDefault()
          return
        }
        onClick?.(event)
      }}
      {...rest}
    />
  )
}
