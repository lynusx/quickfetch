import { useEffect, useLayoutEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { useColorScheme, useReducedMotion } from '@mantine/hooks'

import type { ThemeAppearance, UiDensity, UiScale } from '@shared/ipc'

/**
 * 将用户偏好的明暗选项（system / light / dark）解析为实际生效的 `'light' | 'dark'`，
 * 同步写入文档 `color-scheme`，并在运行期切换时通过 View Transitions API 做柔和淡入淡出。
 */
export const useResolvedAppearance = (
  appearance: ThemeAppearance,
  ready = true,
): 'light' | 'dark' => {
  const systemScheme = useColorScheme('light')
  const reducedMotion = useReducedMotion()
  const resolved: 'light' | 'dark' =
    appearance === 'system' ? systemScheme : appearance
  const [displayed, setDisplayed] = useState<'light' | 'dark'>(resolved)

  // 首屏设置尚未水合前直接跟随，避免初始加载闪烁过渡
  if (!ready && displayed !== resolved) {
    setDisplayed(resolved)
  }

  useLayoutEffect(() => {
    document.documentElement.style.colorScheme = displayed
  }, [displayed])

  useEffect(() => {
    if (!ready || displayed === resolved) return

    const startViewTransition = (
      document as Document & {
        startViewTransition?: (
          arg:
            | (() => void)
            | { update: () => void; types?: string[] },
        ) => unknown
      }
    ).startViewTransition

    if (reducedMotion || typeof startViewTransition !== 'function') {
      queueMicrotask(() => {
        setDisplayed(resolved)
      })
      return
    }

    const apply = () => {
      flushSync(() => {
        document.documentElement.style.colorScheme = resolved
        setDisplayed(resolved)
      })
    }

    // 显式打上 theme-switch 类型，避免全屏 root 过渡与页面内 React <ViewTransition> 冲突
    startViewTransition.call(document, {
      update: apply,
      types: ['theme-switch'],
    })
  }, [displayed, ready, reducedMotion, resolved])

  return displayed
}

/**
 * 直接同步界面密度到根元素 `data-density`，避免逐帧修改 `:root` 间距变量触发整页高频回流。
 */
export const useApplyDensity = (density: UiDensity, ready: boolean): void => {
  useEffect(() => {
    if (!ready) return
    document.documentElement.dataset.density = density
  }, [density, ready])
}

/**
 * 直接调用 `webFrame.setZoomFactor` 并同步 `--app-zoom` 反向补偿 40 DIP 顶带高度，
 * 避免 60fps 连续缩放导致整页光栅化重排与标题栏按钮抖动。
 */
export const useApplyScale = (scale: UiScale, ready: boolean): void => {
  useEffect(() => {
    if (!ready) return
    const factor = scale / 100
    window.electronAPI?.setZoomFactor?.(factor)
    document.documentElement.style.setProperty('--app-zoom', factor.toFixed(4))
  }, [scale, ready])
}
