import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router'

import { cn } from '@/lib/utils'
import classes from './page-shell.module.css'

const PageTransitionContext = createContext<number>(0)

/**
 * 路由切页轻量进场动画提供者：
 * 挂在 AppLayout 中，仅在路由切换（非首屏挂载）时递增 transitionKey，
 * 由 PageTransitionItem 通过纯 CSS @keyframes 播放极短淡入 + 6px 上移；
 * 静止态无 transform，不会给后代 fixed/sticky 元素制造新的包含块。
 */
export const PageTransitionProvider = ({
  children,
}: {
  children: ReactNode
}) => {
  const { pathname } = useLocation()
  const prevPathRef = useRef(pathname)
  const [transitionKey, setTransitionKey] = useState(0)

  useEffect(() => {
    if (prevPathRef.current === pathname) return
    prevPathRef.current = pathname
    setTransitionKey((k) => k + 1)
  }, [pathname])

  return (
    <PageTransitionContext.Provider value={transitionKey}>
      {children}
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
  const transitionKey = useContext(PageTransitionContext)

  return (
    <div
      key={transitionKey}
      className={cn(
        transitionKey > 0 && classes.pageEnter,
        className,
      )}
    >
      {children}
    </div>
  )
}
