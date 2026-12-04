import { createTheme, Modal, ScrollArea, Tooltip } from '@mantine/core'

/**
 * Mantine v9 全局主题配置。
 *
 * 采用 Mantine 默认视觉风格（默认蓝色系、圆角与阴影），
 * 定制字体栈并集中声明全应用高频组件的默认 props，减少各页面重复配置。
 */
export const appTheme = createTheme({
  fontFamily:
    "'Public Sans Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', 'Noto Sans CJK SC', 'Source Han Sans SC', 'WenQuanYi Micro Hei', sans-serif",
  fontFamilyMonospace:
    "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, 'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', 'Noto Sans CJK SC', monospace",
  components: {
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
  },
})
