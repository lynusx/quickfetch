import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { CircleHelp } from 'lucide-react'
import { ActionIcon, Popover, Text } from '@mantine/core'

interface HelpTipProps {
  /** 卡片标题，同时作为触发按钮的无障碍名字 */
  title: string
  /** 说明正文：规则、术语与原因，不放会丢数据之类的后果 */
  children: ReactNode
}

/**
 * 设置项或页头旁的「?」说明卡（基于 Mantine Popover）。
 * 同时支持鼠标悬停、点击切换与键盘 Enter/Escape，兼顾高频查看与无障碍访问。
 */
export const HelpTip = ({ title, children }: HelpTipProps) => {
  const [opened, setOpened] = useState(false)
  const [pinned, setPinned] = useState(false)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const handleMouseEnter = () => {
    clearCloseTimer()
    setOpened(true)
  }

  const handleMouseLeave = () => {
    if (pinned) return
    clearCloseTimer()
    closeTimerRef.current = setTimeout(() => {
      setOpened(false)
    }, 180)
  }

  return (
    <Popover
      opened={opened}
      onChange={(next) => {
        setOpened(next)
        if (!next) setPinned(false)
      }}
      width={300}
      shadow="md"
      withArrow
      position="bottom-start"
      offset={6}
    >
      <Popover.Target>
        <ActionIcon
          type="button"
          variant="subtle"
          color="gray"
          size="xs"
          aria-label={title.endsWith('说明') ? title : `${title}说明`}
          aria-expanded={opened}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          onClick={() => {
            clearCloseTimer()
            setPinned((prev) => {
              const next = !prev
              setOpened(next)
              return next
            })
          }}
        >
          <CircleHelp size={14} strokeWidth={1.75} />
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <Text fz="sm" fw={600} mb={4}>
          {title}
        </Text>
        <Text fz="xs" c="dimmed">
          {children}
        </Text>
      </Popover.Dropdown>
    </Popover>
  )
}
