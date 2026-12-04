import {
  createContext,
  Suspense,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { ReactNode } from 'react'
import { Box } from '@mantine/core'
import { useReducedMotion } from '@mantine/hooks'
import { useLocation, useOutlet } from 'react-router'

import { cn } from '@/lib/utils'
import classes from './page-shell.module.css'

type PageTransitionPhase = 'idle' | 'exiting' | 'entering'

const PAGE_EXIT_DURATION_MS = 90
const PAGE_ENTER_DURATION_MS = 140

const PageTransitionContext = createContext<PageTransitionPhase>('idle')

interface PageTransitionOutletProps {
  fallback: ReactNode
}

/**
 * 路由切页淡出淡入控制器：
 * - 仅在 pathname 变化（不含首屏挂载与根路径重定向）时触发；
 * - 切页时先暂留旧 outlet 并让 PageTransitionItem 同步淡出（90ms），随后切到新 outlet 并淡入（140ms）；
 * - 淡出中途连续切页时直接展示最终目标页；点回原路径时取消退场并平滑淡回；
 * - 遵循 prefers-reduced-motion，开启时跳过延迟直接切换。
 */
export const PageTransitionOutlet = ({
  fallback,
}: PageTransitionOutletProps) => {
  const { pathname } = useLocation()
  const outlet = useOutlet()
  const reducedMotion = useReducedMotion()

  const [state, setState] = useState<{
    displayedPathname: string
    displayedOutlet: ReactNode
    phase: PageTransitionPhase
  }>(() => ({
    displayedPathname: pathname,
    displayedOutlet: outlet,
    phase: 'idle',
  }))

  const latestRef = useRef<{ pathname: string; outlet: ReactNode }>({
    pathname,
    outlet,
  })

  useEffect(() => {
    latestRef.current = { pathname, outlet }
  }, [pathname, outlet])

  if (pathname === state.displayedPathname) {
    // 淡出中途点回原页面：取消退场，由 CSS transition 平滑淡回
    if (state.phase === 'exiting') {
      setState({
        displayedPathname: pathname,
        displayedOutlet: outlet,
        phase: 'idle',
      })
    }
  } else if (reducedMotion || state.displayedPathname === '/') {
    setState({
      displayedPathname: pathname,
      displayedOutlet: outlet,
      phase: 'idle',
    })
  } else if (state.phase !== 'exiting') {
    setState((prev) => ({
      ...prev,
      phase: 'exiting',
    }))
  }

  useEffect(() => {
    if (state.phase !== 'exiting') return
    const timer = window.setTimeout(() => {
      const { pathname: nextPath, outlet: nextOutlet } = latestRef.current
      setState({
        displayedPathname: nextPath,
        displayedOutlet: nextOutlet,
        phase: 'entering',
      })
    }, PAGE_EXIT_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [state.phase])

  useEffect(() => {
    if (state.phase !== 'entering') return
    const timer = window.setTimeout(() => {
      setState((prev) =>
        prev.phase === 'entering' ? { ...prev, phase: 'idle' } : prev,
      )
    }, PAGE_ENTER_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [state.phase])

  const activeOutlet =
    state.phase === 'exiting' ? state.displayedOutlet : outlet

  return (
    <PageTransitionContext.Provider value={state.phase}>
      <Suspense fallback={fallback}>{activeOutlet}</Suspense>
    </PageTransitionContext.Provider>
  )
}

export const PageTransitionItem = ({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) => {
  const phase = useContext(PageTransitionContext)

  return (
    <Box data-phase={phase} className={cn(classes.transitionItem, className)}>
      {children}
    </Box>
  )
}
