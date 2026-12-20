import { ViewTransition } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Box, Group, ScrollArea, Text, Title } from '@mantine/core'

import { useTopbarSlots } from '@/layouts/topbar-slots'
import classes from './page-shell.module.css'

interface PageShellProps {
  title: ReactNode
  /** 标题旁的帮助入口，通常是 HelpTip */
  help?: ReactNode
  /** 跟在标题后面的状态徽标 */
  badge?: ReactNode
  /** 顶栏中段胶囊区（相对整个窗口水平居中） */
  center?: ReactNode
  /** 顶栏右侧纯图标操作区 */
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
  /** 吸附在内容区底部的固定插槽（不随 ScrollArea 滚动，左右下与正文内边距对齐） */
  footer?: ReactNode
  children: ReactNode
}

/**
 * 内容区内容块之间的全宽水平分割带：通过负水平外边距自动抵消 `PageShell` 的 `px="md"`，
 * 贴合悬浮内容大卡左右边缘并复用外壳底色 `--app-shell-bg`。
 */
export const PageSectionDivider = () => (
  <Box className={classes.sectionDivider} aria-hidden="true" />
)

/**
 * 页面骨架：通过 createPortal 将左/中/右页头内容注入一体化顶栏（44 DIP），
 * 正文与底栏渲染进 `AppLayout` 常驻的 4 圆角悬浮内容大卡（`.surface`）。
 *
 * 内容区边距约定：
 * - 骨架统一提供默认内边距（`py="md" px="md"`），各业务页无需手工同步 `mx="md"`；
 * - 内容块之间使用 `<PageSectionDivider />` 即可自动贴边撑满大卡宽度。
 *
 * 横向切页过渡：
 * - 顶栏左/中/右动态槽位使用轻量 `app-fade-enter` 纯淡入，避免不同宽度标题/胶囊在快照下被拉伸；
 * - 页面正文在外层裁剪视口上使用非具名 `<ViewTransition enter="page-fade" exit="page-fade" default="none">`
 *   （前面不包裹额外宿主 DOM 节点以保证 React 19.3 激活进出场过渡），既防止滚动后切页快照溢出顶栏，
 *   也避免有/无吸底栏页面切换时旧快照纵向变形。
 */
export const PageShell = ({
  title,
  help,
  badge,
  center,
  actions,
  description,
  contentMaxWidth,
  fillViewport = false,
  footer,
  children,
}: PageShellProps) => {
  const topbarSlots = useTopbarSlots()

  return (
    <>
      {topbarSlots.left
        ? createPortal(
            <Group
              gap="xs"
              wrap="nowrap"
              miw={0}
              className={`${classes.headerLeftInner} app-fade-enter`}
            >
              <Title order={4} fw={600} lineClamp={1}>
                {title}
              </Title>
              {help ? (
                <Box
                  className={`${classes.headerInteractive} app-topbar-actions`}
                  style={{ flexShrink: 0, display: 'inline-flex' }}
                >
                  {help}
                </Box>
              ) : null}
              {badge ? (
                <Box style={{ flexShrink: 0, display: 'inline-flex' }}>
                  {badge}
                </Box>
              ) : null}
            </Group>,
            topbarSlots.left,
          )
        : null}

      {topbarSlots.center && center
        ? createPortal(
            <Box className={`${classes.headerCenterInner} app-fade-enter`}>
              {center}
            </Box>,
            topbarSlots.center,
          )
        : null}

      {topbarSlots.right && actions
        ? createPortal(
            <Group
              gap={4}
              wrap="nowrap"
              className={`${classes.headerRightInner} app-fade-enter`}
            >
              {actions}
            </Group>,
            topbarSlots.right,
          )
        : null}

      <ViewTransition enter="page-fade" exit="page-fade" default="none">
        <Box className={classes.bodyViewport}>
          {fillViewport ? (
            <Box className={classes.fillContainer}>
              <Box
                className={classes.fillInner}
                maw={contentMaxWidth}
                mx={contentMaxWidth ? 'auto' : undefined}
                py="md"
                px="md"
              >
                {description ? (
                  <Text fz="xs" c="dimmed" mb="md" style={{ flexShrink: 0 }}>
                    {description}
                  </Text>
                ) : null}
                {children}
              </Box>
            </Box>
          ) : (
            <ScrollArea
              className={classes.scroll}
              classNames={{
                viewport: classes.viewport,
                content: classes.scrollContent,
              }}
              scrollbarSize={8}
            >
              <Box
                className={classes.scrollInner}
                maw={contentMaxWidth}
                mx={contentMaxWidth ? 'auto' : undefined}
                py="md"
                px="md"
              >
                {description ? (
                  <Text fz="xs" c="dimmed" mb="md">
                    {description}
                  </Text>
                ) : null}
                {children}
              </Box>
            </ScrollArea>
          )}
        </Box>
      </ViewTransition>

      {footer ? (
        <Box className={classes.footer}>
          <Box
            maw={contentMaxWidth}
            mx={contentMaxWidth ? 'auto' : undefined}
            px="md"
            pt="xs"
            pb="md"
          >
            {footer}
          </Box>
        </Box>
      ) : null}
    </>
  )
}
