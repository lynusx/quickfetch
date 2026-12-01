import { useEffect, useLayoutEffect } from 'react'
import { useColorScheme } from '@mantine/hooks'

import type { ThemeAppearance, UiDensity, UiScale } from '@shared/ipc'

/**
 * 将用户偏好的明暗选项（system / light / dark）解析为实际生效的 `'light' | 'dark'`，
 * 并同步写入文档 `color-scheme`，让原生滚动条与日期控件跟随切换。
 */
export const useResolvedAppearance = (
  appearance: ThemeAppearance,
): 'light' | 'dark' => {
  const systemScheme = useColorScheme('light')
  const resolved: 'light' | 'dark' =
    appearance === 'system' ? systemScheme : appearance

  useLayoutEffect(() => {
    document.documentElement.style.colorScheme = resolved
  }, [resolved])

  return resolved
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
