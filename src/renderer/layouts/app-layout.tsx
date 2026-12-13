import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AppShell,
  Tooltip,
  UnstyledButton,
  useAppShellResize,
} from '@mantine/core'
import { useHotkeys, useOs } from '@mantine/hooks'

import { BrandMark } from '@/components/brand-mark/brand-mark'
import { DEFAULT_PREFERENCES, SIDEBAR_WIDTH_RANGE } from '@shared/ipc'
import { Outlet } from 'react-router'
import { useSettingsStore } from '@/features/settings/settingsStore'
import { AppSidebar } from './app-sidebar'
import { TopbarSlotsContext } from './topbar-slots'
import classes from './app-layout.module.css'

const SIDEBAR_DEFAULT_WIDTH = SIDEBAR_WIDTH_RANGE.default
const SIDEBAR_MIN_EXPANDED_WIDTH = SIDEBAR_WIDTH_RANGE.min
const SIDEBAR_MAX_WIDTH = SIDEBAR_WIDTH_RANGE.max
const SIDEBAR_COLLAPSED_WIDTH = 64
const SIDEBAR_COLLAPSE_THRESHOLD = 112

const clampExpandedWidth = (value: number): number => {
  if (!Number.isFinite(value)) return SIDEBAR_DEFAULT_WIDTH
  return Math.min(
    SIDEBAR_MAX_WIDTH,
    Math.max(SIDEBAR_MIN_EXPANDED_WIDTH, Math.round(value)),
  )
}

/**
 * 应用外壳（基于 Mantine AppShell + useAppShellResize）。
 *
 * - Header 承载 44 DIP 一体化顶栏（高度与右侧 `TopbarActionButton` 按 zoom 反向补偿以对齐 Windows 控制按钮，其余内部控件跟随缩放），采用三段式网格布局（左 BrandMark + 页面标题 / 中胶囊 / 右纯图标操作 + Windows 控制按钮避让区），由 PageShell 通过 createPortal 注入各页内容；
 * - Navbar 无右分割线，与顶栏共用 --app-shell-bg（外壳沉底），右侧悬浮 4 圆角内容大卡（--app-content-bg）；
 * - 内容大卡左边框支持 hover 高亮与 64px ~ 360px 全程 1:1 连续跟手拖拽（不响应双击重置）：
 *   宽度 <= 112px 时文字平滑淡出为纯图标态；松手时 < 112px 收拢到 64px，从折叠态拉出且落在 [112px, 220px) 自动展开到默认 220px，从展开态缩进 [112px, 160px) 回弹至最小可读宽 160px，160px ~ 360px 记忆自定义宽度；
 * - 单击顶栏左上角 BrandMark 或按 Ctrl/Cmd + B 切换折叠态，展开时重置为默认 220px，宽度与折叠态均持久化到 settings.json；
 * - Main 占满剩余视口高度并常驻承载 4 圆角悬浮内容大卡（`.surface`），切页时仅大卡内部正文由 PageShell 的 React `<ViewTransition enter="page-fade" exit="page-fade">` 原位淡入淡出，顶栏动态槽位走轻量 CSS 淡入（`app-fade-enter`），BrandMark、侧边栏与内容大卡外框保持静止不闪烁。
 */
const LayoutPage = () => {
  const hydrated = useSettingsStore((state) => state.settings !== null)
  const collapsed = useSettingsStore(
    (state) =>
      state.settings?.preferences.sidebarCollapsed ??
      DEFAULT_PREFERENCES.sidebarCollapsed,
  )
  const storedWidth = useSettingsStore(
    (state) =>
      state.settings?.preferences.sidebarWidth ??
      DEFAULT_PREFERENCES.sidebarWidth,
  )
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
      collapseThreshold: SIDEBAR_COLLAPSE_THRESHOLD,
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

      // 键盘操作：从 64px 右移直接展开到默认 220px；在 160px 左移直接收拢到 64px，避免卡死在死区边界
      if (!fromPointerDrag) {
        if (collapsed && navbar > SIDEBAR_COLLAPSED_WIDTH) {
          void savePreferences({
            sidebarCollapsed: false,
            sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
          })
          resize.navbar.setSize(SIDEBAR_DEFAULT_WIDTH)
          return
        }
        if (!collapsed && navbar < SIDEBAR_MIN_EXPANDED_WIDTH) {
          void savePreferences({ sidebarCollapsed: true })
          resize.navbar.setSize(SIDEBAR_COLLAPSED_WIDTH)
          return
        }
      }

      if (navbar < SIDEBAR_COLLAPSE_THRESHOLD) {
        void savePreferences({ sidebarCollapsed: true })
        resize.navbar.setSize(SIDEBAR_COLLAPSED_WIDTH)
        return
      }

      // 从折叠态往右拉出且落在 [112px, 220px) 区间松手，自动展开为默认 220px
      if (collapsed && navbar < SIDEBAR_DEFAULT_WIDTH) {
        void savePreferences({
          sidebarCollapsed: false,
          sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
        })
        resize.navbar.setSize(SIDEBAR_DEFAULT_WIDTH)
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

  const os = useOs()
  const toggleShortcutLabel = os === 'macos' ? '⌘B' : 'Ctrl+B'
  const [leftSlot, setLeftSlot] = useState<HTMLDivElement | null>(null)
  const [centerSlot, setCenterSlot] = useState<HTMLDivElement | null>(null)
  const [rightSlot, setRightSlot] = useState<HTMLDivElement | null>(null)

  const topbarSlots = useMemo(
    () => ({ left: leftSlot, center: centerSlot, right: rightSlot }),
    [leftSlot, centerSlot, rightSlot],
  )

  const sidebarCollapsed = isDraggingNavbar
    ? (previewCompact ?? collapsed)
    : collapsed

  const toggleLabel = sidebarCollapsed ? '展开侧边栏' : '折叠侧边栏'

  return (
    <TopbarSlotsContext.Provider value={topbarSlots}>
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
        <AppShell.Header className={classes.header} withBorder={false}>
          <div className={classes.headerGrid}>
            <div className={classes.headerLeft}>
              <div className={classes.brandSlot}>
                <Tooltip
                  label={`${toggleLabel} (${toggleShortcutLabel})`}
                  position="bottom-start"
                  openDelay={400}
                >
                  <UnstyledButton
                    type="button"
                    className={`${classes.brandButton} app-topbar-actions`}
                    onClick={toggleCollapsed}
                    aria-label={toggleLabel}
                  >
                    <BrandMark />
                  </UnstyledButton>
                </Tooltip>
              </div>
              <div ref={setLeftSlot} className={classes.leftSlot} />
            </div>

            <div className={classes.headerCenter}>
              <div
                ref={setCenterSlot}
                className={`${classes.centerSlot} app-topbar-actions`}
              />
            </div>

            <div className={classes.headerRight}>
              <div
                ref={setRightSlot}
                className={`${classes.rightSlot} app-topbar-actions`}
              />
            </div>
          </div>
        </AppShell.Header>
        <AppShell.Navbar className={classes.navbar} withBorder={false} p={0}>
          <AppSidebar collapsed={sidebarCollapsed} />
        </AppShell.Navbar>
        <AppShell.Main className={classes.main}>
          <div className={classes.surface}>
            <Outlet />
          </div>
        </AppShell.Main>
      </AppShell>
    </TopbarSlotsContext.Provider>
  )
}

export default LayoutPage
