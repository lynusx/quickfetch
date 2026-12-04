import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { AppShell, Center, Loader, useAppShellResize } from '@mantine/core'
import { useHotkeys } from '@mantine/hooks'
import { Outlet } from 'react-router'

import { SIDEBAR_WIDTH_RANGE } from '@shared/ipc'
import { PageTransitionProvider } from '@/components/page-shell/page-transition-context'
import {
  selectPreferences,
  useSettingsStore,
} from '@/features/settings/settingsStore'
import { AppSidebar } from './app-sidebar'
import classes from './app-layout.module.css'

const SIDEBAR_DEFAULT_WIDTH = SIDEBAR_WIDTH_RANGE.default
const SIDEBAR_MAX_WIDTH = SIDEBAR_WIDTH_RANGE.max
const SIDEBAR_COLLAPSED_WIDTH = 64
const SIDEBAR_COMPACT_THRESHOLD = SIDEBAR_WIDTH_RANGE.min

const clampExpandedWidth = (value: number): number => {
  if (!Number.isFinite(value)) return SIDEBAR_DEFAULT_WIDTH
  return Math.min(
    SIDEBAR_MAX_WIDTH,
    Math.max(SIDEBAR_COMPACT_THRESHOLD, Math.round(value)),
  )
}

const PageLoader = () => (
  <Center style={{ flex: 1 }}>
    <Loader size="md" />
  </Center>
)

/**
 * 应用外壳（基于 Mantine AppShell + useAppShellResize）。
 *
 * - Header 承载 40 DIP Electron 无边框顶栏拖拽区；
 * - Navbar 无右分割线，与顶栏、右侧标题区共用 --app-shell-bg；
 * - 内容区左边框支持 hover 高亮与 64px ~ 360px 全程 1:1 连续跟手拖拽（不响应双击重置）：
 *   宽度 <= 100px 时文字平滑淡出为纯图标态，若在 < 100px 区间松手则带 180ms 过渡轻收拢到 64px，拖拽松手时记忆自定义宽度；
 * - 单击侧边栏左上角图标或按 Ctrl/Cmd + B 切换折叠态，展开时重置为默认 220px，宽度与折叠态均持久化到 localStorage；
 * - Main 占满剩余视口高度，内嵌 Suspense 边界，切页懒加载时侧边栏保持稳定不闪烁。
 */
const LayoutPage = () => {
  const hydrated = useSettingsStore((state) => state.settings !== null)
  const { sidebarCollapsed: collapsed, sidebarWidth: storedWidth } =
    useSettingsStore(selectPreferences)
  const savePreferences = useSettingsStore((state) => state.savePreferences)

  const expandedWidth = clampExpandedWidth(storedWidth)
  const [previewCompact, setPreviewCompact] = useState<boolean | null>(null)
  const wasPointerDraggingRef = useRef(false)
  const syncedHydratedRef = useRef(false)

  const initialSizes = useMemo(
    () => ({
      navbar: collapsed ? SIDEBAR_COLLAPSED_WIDTH : expandedWidth,
    }),
    // 仅作为 useAppShellResize 初始值，后续通过 controller 与回调同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const navbarResizeOptions = useMemo(
    () => ({
      min: SIDEBAR_COLLAPSED_WIDTH,
      max: SIDEBAR_MAX_WIDTH,
      collapseThreshold: SIDEBAR_COMPACT_THRESHOLD,
      label: '调整侧边栏宽度',
    }),
    [],
  )

  const resize = useAppShellResize({
    navbar: navbarResizeOptions,
    initialSizes,
    onCollapseChange: (section, nextCompact) => {
      if (section !== 'navbar') return
      setPreviewCompact(nextCompact)
    },
    onResizeEnd: ({ navbar }) => {
      const fromPointerDrag = wasPointerDraggingRef.current
      wasPointerDraggingRef.current = false
      setPreviewCompact(null)
      if (navbar === undefined) return

      // 键盘从 64px 按方向键右移时，跳过 < 100px 极窄区直接展开到 100px，避免被收拢回 64px
      if (
        !fromPointerDrag &&
        collapsed &&
        navbar > SIDEBAR_COLLAPSED_WIDTH &&
        navbar < SIDEBAR_COMPACT_THRESHOLD
      ) {
        void savePreferences({
          sidebarCollapsed: false,
          sidebarWidth: SIDEBAR_COMPACT_THRESHOLD,
        })
        resize.navbar.setSize(SIDEBAR_COMPACT_THRESHOLD)
        return
      }

      if (navbar < SIDEBAR_COMPACT_THRESHOLD) {
        void savePreferences({ sidebarCollapsed: true })
        resize.navbar.setSize(SIDEBAR_COLLAPSED_WIDTH)
        return
      }

      const clamped = clampExpandedWidth(navbar)
      void savePreferences({ sidebarCollapsed: false, sidebarWidth: clamped })
      if (clamped !== navbar) {
        resize.navbar.setSize(clamped)
      }
    },
  })

  const isDraggingNavbar = resize.activeSection === 'navbar'

  useEffect(() => {
    wasPointerDraggingRef.current = isDraggingNavbar
  }, [isDraggingNavbar])

  // settings.json 异步加载完成后，同步一次已持久化的侧边栏宽度/折叠态
  useEffect(() => {
    if (!hydrated || syncedHydratedRef.current) return
    syncedHydratedRef.current = true
    resize.navbar.setSize(collapsed ? SIDEBAR_COLLAPSED_WIDTH : expandedWidth)
  }, [collapsed, expandedWidth, hydrated, resize.navbar])

  // 屏蔽 Mantine 原生 resizeHandle 双击触发的 reset()，边框线仅保留拖拽与键盘微调
  const appShellResize = useMemo(
    () => ({
      ...resize,
      navbar: {
        ...resize.navbar,
        reset: () => {},
      },
    }),
    [resize],
  )

  const toggleCollapsed = useCallback(() => {
    const nextCollapsed = !collapsed
    if (nextCollapsed) {
      void savePreferences({ sidebarCollapsed: true })
      resize.navbar.setSize(SIDEBAR_COLLAPSED_WIDTH)
      return
    }
    void savePreferences({
      sidebarCollapsed: false,
      sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
    })
    resize.navbar.setSize(SIDEBAR_DEFAULT_WIDTH)
  }, [collapsed, resize.navbar, savePreferences])

  useHotkeys([['mod+B', toggleCollapsed]])

  const sidebarCollapsed = isDraggingNavbar
    ? (previewCompact ?? collapsed)
    : collapsed

  return (
    <AppShell
      header={{ height: 'var(--app-topbar-height)' }}
      navbar={{
        width: collapsed ? SIDEBAR_COLLAPSED_WIDTH : expandedWidth,
        breakpoint: 0,
      }}
      resize={appShellResize}
      transitionDuration={180}
      transitionTimingFunction="cubic-bezier(0.2, 0, 0, 1)"
      padding={0}
      classNames={{
        resizeHandle: classes.resizeHandle,
      }}
    >
      <AppShell.Header
        className={classes.header}
        withBorder
        aria-hidden="true"
      />
      <AppShell.Navbar className={classes.navbar} withBorder={false} p={0}>
        <AppSidebar
          collapsed={sidebarCollapsed}
          onToggleCollapsed={toggleCollapsed}
        />
      </AppShell.Navbar>
      <AppShell.Main className={classes.main}>
        <PageTransitionProvider>
          <Suspense fallback={<PageLoader />}>
            <Outlet />
          </Suspense>
        </PageTransitionProvider>
      </AppShell.Main>
    </AppShell>
  )
}

export default LayoutPage
