import { Suspense } from 'react'
import { AppShell, Center, Loader } from '@mantine/core'
import { useHotkeys, useLocalStorage } from '@mantine/hooks'
import { Outlet } from 'react-router'

import { PageTransitionProvider } from '@/components/page-shell/page-transition-context'
import { AppSidebar } from './app-sidebar'
import classes from './app-layout.module.css'

const SIDEBAR_EXPANDED_WIDTH = 220
const SIDEBAR_COLLAPSED_WIDTH = 64

const PageLoader = () => (
  <Center style={{ flex: 1 }}>
    <Loader size="md" />
  </Center>
)

/**
 * 应用外壳（基于 Mantine AppShell）。
 *
 * - Header 承载 40 DIP Electron 无边框顶栏拖拽区；
 * - Navbar 无右分割线，与顶栏、右侧标题区共用 --app-shell-bg，支持 Ctrl/Cmd + B 折叠；
 * - 使用 AppShell 原生 transitionDuration / transitionTimingFunction 同步过渡 Navbar 与 Main；
 * - Main 占满剩余视口高度，内嵌 Suspense 边界，切页懒加载时侧边栏保持稳定不闪烁。
 */
const LayoutPage = () => {
  const [collapsed, setCollapsed] = useLocalStorage<boolean>({
    key: 'quickfetch.sidebar.collapsed',
    defaultValue: false,
  })

  const toggleCollapsed = () => setCollapsed((prev) => !prev)

  useHotkeys([['mod+B', toggleCollapsed]])

  return (
    <AppShell
      header={{ height: 'var(--app-topbar-height)' }}
      navbar={{
        width: collapsed ? SIDEBAR_COLLAPSED_WIDTH : SIDEBAR_EXPANDED_WIDTH,
        breakpoint: 0,
      }}
      transitionDuration={180}
      transitionTimingFunction="cubic-bezier(0.2, 0, 0, 1)"
      padding={0}
    >
      <AppShell.Header
        className={classes.header}
        withBorder={false}
        aria-hidden="true"
      />
      <AppShell.Navbar className={classes.navbar} withBorder={false} p={0}>
        <AppSidebar collapsed={collapsed} onToggle={toggleCollapsed} />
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
