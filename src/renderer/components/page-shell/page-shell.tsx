import { ViewTransition } from 'react'
import type { ReactNode } from 'react'
import { Box, Group, ScrollArea, Text, Title } from '@mantine/core'

import classes from './page-shell.module.css'

interface PageShellProps {
  title: ReactNode
  /** 标题旁的帮助入口，通常是 HelpTip */
  help?: ReactNode
  /** 跟在标题后面的状态徽标 */
  badge?: ReactNode
  /** 标题栏右侧操作区，与左侧标题两端对齐 */
  actions?: ReactNode
  /** 页面引导句，放在正文顶部随内容滚动；不传就不占位 */
  description?: ReactNode
  /** 正文最大宽度；省略时全宽铺满内容视口（仅设置页等单列表单传如 760px） */
  contentMaxWidth?: string
  /**
   * 填满视口模式：关闭外层页面滚动，由正文内部 flex 区域自适应剩余高度
   *（如 Excel 解析工作区，避免双滚动条与魔法高度计算）。
   */
  fillViewport?: boolean
  /** 吸附在内容区底部的固定插槽（不随 ScrollArea 滚动，左右与正文内边距对齐） */
  footer?: ReactNode
  children: ReactNode
}

/**
 * 页面骨架：顶部固定标题栏（与左侧导航栏 Logo 区等高对齐）+ 带左上圆角与左/上边框的内容区。
 *
 * 横向切页过渡通过具名 `<ViewTransition share="page-fade" default="none">` 内聚在骨架内：
 * - 外层 `.shell` 与 `.surface` 边框保持在 Live Root，切页时边框零闪烁；
 * - 路由卸载旧页、挂载新页时由 `HashRouter` 内置 `startTransition` 自动配对淡入淡出；
 * - 页内筛选/状态变更不卸载 `PageShell`，`default="none"` 保证不会误触标题闪烁。
 */
export const PageShell = ({
  title,
  help,
  badge,
  actions,
  description,
  contentMaxWidth,
  fillViewport = false,
  footer,
  children,
}: PageShellProps) => (
  <Box className={classes.shell}>
    <Box className={classes.header}>
      <ViewTransition name="page-header" share="page-fade" default="none">
        <Box className={classes.headerInner}>
          <Group
            justify="space-between"
            gap="sm"
            wrap="nowrap"
            w="100%"
            px="md"
            miw={0}
          >
            <Group gap="sm" wrap="nowrap" miw={0}>
              <Title order={3} lineClamp={1}>
                {title}
              </Title>
              {help ? <Box style={{ flexShrink: 0 }}>{help}</Box> : null}
              {badge ? <Box style={{ flexShrink: 0 }}>{badge}</Box> : null}
            </Group>
            {actions ? (
              <Group gap="xs" wrap="nowrap" miw={0}>
                {actions}
              </Group>
            ) : null}
          </Group>
        </Box>
      </ViewTransition>
    </Box>

    <Box className={classes.surface}>
      {fillViewport ? (
        <ViewTransition name="page-body" share="page-fade" default="none">
          <Box className={classes.fillContainer}>
            <Box
              className={classes.fillInner}
              maw={contentMaxWidth}
              mx={contentMaxWidth ? 'auto' : undefined}
              px="md"
              py="sm"
            >
              {description ? (
                <Text fz="xs" c="dimmed" mb="md" style={{ flexShrink: 0 }}>
                  {description}
                </Text>
              ) : null}
              {children}
            </Box>
          </Box>
        </ViewTransition>
      ) : (
        <ScrollArea
          className={classes.scroll}
          classNames={{
            viewport: classes.viewport,
            content: classes.scrollContent,
          }}
          scrollbarSize={8}
        >
          <ViewTransition name="page-body" share="page-fade" default="none">
            <Box className={classes.scrollTransition}>
              <Box
                className={classes.scrollInner}
                maw={contentMaxWidth}
                mx={contentMaxWidth ? 'auto' : undefined}
                px="md"
                py="sm"
              >
                {description ? (
                  <Text fz="xs" c="dimmed" mb="md">
                    {description}
                  </Text>
                ) : null}
                {children}
              </Box>
            </Box>
          </ViewTransition>
        </ScrollArea>
      )}
      {footer ? (
        <Box className={classes.footer}>
          <Box
            maw={contentMaxWidth}
            mx={contentMaxWidth ? 'auto' : undefined}
            px="md"
          >
            {footer}
          </Box>
        </Box>
      ) : null}
    </Box>
  </Box>
)
