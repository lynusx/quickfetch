import { useLayoutEffect, useMemo, useRef, useState } from 'react'

import classes from './tree-select.module.css'

/** 单个普通标签的最大宽度（需与 tree-select.module.css 中 .treePill 的 max-width 一致） */
const MAX_PILL_WIDTH_PX = 140
/** 默认回退值：容器尚未完成首次测量时使用 */
const FALLBACK_MAX_DISPLAYED = 2
/** 预留给紧凑输入光标（1px）及亚像素舍入的安全余量 */
const WIDTH_SAFETY_BUFFER_PX = 4
/** Mantine Pill (sm) 默认左右内边距之和（10px * 2） */
const DEFAULT_PILL_PADDING_X_PX = 20
/** .treePillsList 默认 gap（4px） */
const DEFAULT_PILL_GAP_PX = 4
/** 默认字号与字体回退（与 theme.ts 中 fontSizes.xs 一致） */
const DEFAULT_PILL_FONT = '400 13px sans-serif'

export interface ComputeMaxDisplayedValuesOptions {
  /** 标签容器当前实际可用宽度（px） */
  availableWidth: number
  /** 每个已选标签的自然渲染宽度（px，内部会按 maxPillWidth 上限截断） */
  itemWidths: readonly number[]
  /** 给定溢出个数时，溢出标签（如 "+12"）的渲染宽度（px） */
  overflowWidthOf: (overflowCount: number) => number
  /** 标签之间的水平间距（px） */
  gap?: number
  /** 单个普通标签的最大宽度上限（px） */
  maxPillWidth?: number
  /** 容器未测量出有效宽度时的回退值 */
  fallback?: number
}

/**
 * 按容器实际可用宽度计算最多可完整展示的标签个数。
 *
 * - 全部标签能完整放下时返回 `itemWidths.length`（不显示 `+N`）
 * - 放不下时从多到少枚举，找到能同时容纳前 `k` 个标签与 `+(total - k)` 的最大 `k`
 * - 极窄宽度下保底返回 `1`，避免框内只剩孤立的 `+N`
 */
export const computeMaxDisplayedValues = ({
  availableWidth,
  itemWidths,
  overflowWidthOf,
  gap = DEFAULT_PILL_GAP_PX,
  maxPillWidth = MAX_PILL_WIDTH_PX,
  fallback = FALLBACK_MAX_DISPLAYED,
}: ComputeMaxDisplayedValuesOptions): number => {
  const total = itemWidths.length
  if (total <= 1) return Math.max(1, total)
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return fallback

  // 前缀和：prefix[k] 表示前 k 个标签（含其间 gap）的总宽度
  const prefix = new Array<number>(total + 1)
  prefix[0] = 0
  for (let i = 0; i < total; i += 1) {
    const clamped = Math.min(Math.max(0, itemWidths[i]), maxPillWidth)
    prefix[i + 1] = prefix[i] + clamped + (i > 0 ? gap : 0)
  }

  if (prefix[total] <= availableWidth) {
    return total
  }

  for (let count = total - 1; count >= 1; count -= 1) {
    const overflowWidth = Math.max(0, overflowWidthOf(total - count))
    if (prefix[count] + gap + overflowWidth <= availableWidth) {
      return count
    }
  }

  return 1
}

interface PillMetrics {
  availableWidth: number
  gap: number
  paddingX: number
  font: string
}

let measureCanvas: HTMLCanvasElement | null = null

const measureTextWidth = (text: string, font: string): number => {
  if (typeof document === 'undefined') return text.length * 8
  measureCanvas ??= document.createElement('canvas')
  const ctx = measureCanvas.getContext('2d')
  if (!ctx) return text.length * 8
  ctx.font = font
  return Math.ceil(ctx.measureText(text).width)
}

const readPillMetrics = (container: HTMLElement): PillMetrics => {
  const pillsList =
    container.querySelector<HTMLElement>(`.${classes.treePillsList}`) ??
    container
  const listStyle = window.getComputedStyle(pillsList)
  const gap = Number.parseFloat(listStyle.columnGap) || DEFAULT_PILL_GAP_PX

  const samplePill = pillsList.querySelector<HTMLElement>('.mantine-Pill-root')
  let paddingX = DEFAULT_PILL_PADDING_X_PX
  let font = DEFAULT_PILL_FONT

  if (samplePill) {
    const pillStyle = window.getComputedStyle(samplePill)
    const padLeft = Number.parseFloat(pillStyle.paddingLeft) || 0
    const padRight = Number.parseFloat(pillStyle.paddingRight) || 0
    if (padLeft + padRight > 0) {
      paddingX = Math.ceil(padLeft + padRight) + 1
    }
    const fontWeight = pillStyle.fontWeight || '400'
    const fontSize = pillStyle.fontSize || '13px'
    const fontFamily = pillStyle.fontFamily || 'sans-serif'
    font = `${fontWeight} ${fontSize} ${fontFamily}`
  } else {
    const fontFamily = listStyle.fontFamily || 'sans-serif'
    font = `400 13px ${fontFamily}`
  }

  // clientWidth 包含 padding，必须扣除 pillsList 左右 padding（含 clearable 的 paddingInlineEnd）
  // 以及末尾紧凑输入光标（.treeInputFieldCompact）占用的 gap + 1px
  const listPadLeft = Number.parseFloat(listStyle.paddingLeft) || 0
  const listPadRight = Number.parseFloat(listStyle.paddingRight) || 0
  const contentWidth = pillsList.clientWidth - listPadLeft - listPadRight
  const trailingInputReserve = gap + 1 + WIDTH_SAFETY_BUFFER_PX
  const availableWidth =
    contentWidth > 0 ? Math.max(0, contentWidth - trailingInputReserve) : 0

  return { availableWidth, gap, paddingX, font }
}

/**
 * 监听 TreeSelect 外层容器宽度变化，按实际可用宽度动态计算 `maxDisplayedValues`。
 */
export const useTreeSelectCapacity = (selectedLabels: readonly string[]) => {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [metrics, setMetrics] = useState<PillMetrics>({
    availableWidth: 0,
    gap: DEFAULT_PILL_GAP_PX,
    paddingX: DEFAULT_PILL_PADDING_X_PX,
    font: DEFAULT_PILL_FONT,
  })

  const hasSelected = selectedLabels.length > 0

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return

    const sync = () => {
      const next = readPillMetrics(container)
      setMetrics((prev) =>
        prev.availableWidth === next.availableWidth &&
        prev.gap === next.gap &&
        prev.paddingX === next.paddingX &&
        prev.font === next.font
          ? prev
          : next,
      )
    }

    sync()

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(sync)
    observer.observe(container)
    const pillsList = container.querySelector<HTMLElement>(
      `.${classes.treePillsList}`,
    )
    if (pillsList && pillsList !== container) {
      observer.observe(pillsList)
    }

    return () => {
      observer.disconnect()
    }
  }, [hasSelected])

  const maxDisplayedValues = useMemo(() => {
    if (selectedLabels.length <= 1) return Math.max(1, selectedLabels.length)

    const pillWidthOf = (text: string) =>
      measureTextWidth(text, metrics.font) + metrics.paddingX

    return computeMaxDisplayedValues({
      availableWidth: metrics.availableWidth,
      itemWidths: selectedLabels.map(pillWidthOf),
      overflowWidthOf: (overflow) => pillWidthOf(`+${overflow}`),
      gap: metrics.gap,
    })
  }, [selectedLabels, metrics])

  return {
    containerRef,
    maxDisplayedValues,
    hasOverflow: selectedLabels.length > maxDisplayedValues,
  }
}
