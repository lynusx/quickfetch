import type { ReactNode } from 'react'
import { DataList, HoverCard, ScrollArea } from '@mantine/core'

export interface SummaryDetailItem {
  label: string
  value: string
}

interface SummaryHoverCardProps {
  items: readonly SummaryDetailItem[]
  children: ReactNode
}

/**
 * 折叠筛选摘要的悬浮详情卡片：以水平 DataList 完整分项展示参数，超长时支持移入滚动。
 */
export const SummaryHoverCard = ({
  items,
  children,
}: SummaryHoverCardProps) => {
  if (items.length === 0) return <>{children}</>

  return (
    <HoverCard
      width={420}
      shadow="md"
      position="bottom-start"
      withArrow
      openDelay={180}
      closeDelay={120}
    >
      <HoverCard.Target>{children}</HoverCard.Target>
      <HoverCard.Dropdown p="sm">
        <ScrollArea.Autosize mah={280} type="auto" scrollbarSize={6}>
          <DataList
            orientation="horizontal"
            size="xs"
            gap="xs"
            labelWidth={56}
            className="tabular"
          >
            {items.map((item) => (
              <DataList.Item key={item.label}>
                <DataList.ItemLabel>{item.label}</DataList.ItemLabel>
                <DataList.ItemValue style={{ wordBreak: 'break-word' }}>
                  {item.value}
                </DataList.ItemValue>
              </DataList.Item>
            ))}
          </DataList>
        </ScrollArea.Autosize>
      </HoverCard.Dropdown>
    </HoverCard>
  )
}
