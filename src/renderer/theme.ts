import {
  Button,
  createTheme,
  Modal,
  ScrollArea,
  Tooltip,
  TreeSelect,
} from '@mantine/core'

const TREE_SELECT_WHEEL_MAX_STEP_PX = 56
const WHEEL_LINE_PX = 16

/**
 * 限制 TreeSelect 下拉框的离散鼠标滚轮步长（约 2 项 / 56px），
 * 仅拦截单次位移超过阈值的滚轮事件，保留触控板精细平滑滚动。
 * 使用原生 non-passive listener，避免 React 合成 onWheel 无法 preventDefault。
 */
const attachTreeSelectWheelThrottle = (
  viewport: HTMLDivElement | null,
): (() => void) | void => {
  if (!viewport) return

  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.deltaY === 0) return
    if (viewport.scrollHeight <= viewport.clientHeight) return

    const pixelDelta =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? event.deltaY * WHEEL_LINE_PX
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? event.deltaY * viewport.clientHeight
          : event.deltaY

    if (Math.abs(pixelDelta) <= TREE_SELECT_WHEEL_MAX_STEP_PX) return

    event.preventDefault()
    viewport.scrollTop += Math.sign(pixelDelta) * TREE_SELECT_WHEEL_MAX_STEP_PX
  }

  viewport.addEventListener('wheel', onWheel, { passive: false })
  return () => {
    viewport.removeEventListener('wheel', onWheel)
  }
}

/**
 * Mantine v9 全局主题配置。
 *
 * 采用 Mantine 默认视觉风格（默认蓝色系、圆角与阴影），
 * 定制字体栈并集中声明全应用高频组件的默认 props，减少各页面重复配置。
 */
export const appTheme = createTheme({
  fontSizes: {
    xs: '0.8125rem',
  },
  fontFamily:
    "'Public Sans Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', 'Noto Sans CJK SC', 'Source Han Sans SC', 'WenQuanYi Micro Hei', sans-serif",
  fontFamilyMonospace:
    "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, 'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', 'Noto Sans CJK SC', monospace",
  components: {
    Button: Button.extend({
      styles: {
        // Public Sans + 微软雅黑混排在 Mantine 默认 line-height: 1 下中文略偏上，
        // 放宽行高并下移 1px 校正按钮内文字视觉居中（避免 transform 亚像素发虚）
        label: {
          lineHeight: 1.2,
          paddingTop: 1,
        },
      },
    }),
    Modal: Modal.extend({
      defaultProps: {
        centered: true,
        radius: 'md',
      },
    }),
    Tooltip: Tooltip.extend({
      defaultProps: {
        withArrow: true,
        openDelay: 250,
      },
    }),
    ScrollArea: ScrollArea.extend({
      defaultProps: {
        type: 'auto',
      },
    }),
    TreeSelect: TreeSelect.extend({
      defaultProps: {
        maxDisplayedValuesContent: (overflow: number) => `+${overflow}`,
        scrollAreaProps: {
          viewportRef: attachTreeSelectWheelThrottle,
        },
      },
    }),
  },
})
