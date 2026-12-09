import assert from 'node:assert/strict'
import { describe, it } from 'vitest'

import { computeMaxDisplayedValues } from '../../src/renderer/components/tree-select/tree-select-capacity'

describe('TreeSelect 动态容量计算', () => {
  const overflowWidthOf = (n: number) => 20 + String(`+${n}`).length * 8

  it('全部标签都能放下时返回全部个数（不溢出）', () => {
    // 4 个 40px 标签 + 3 个 4px 间距 = 172px
    const max = computeMaxDisplayedValues({
      availableWidth: 180,
      itemWidths: [40, 40, 40, 40],
      overflowWidthOf,
      gap: 4,
    })
    assert.equal(max, 4)
  })

  it('按实际可用宽度尽量多展示短标签，放不下再预留 +N 空间', () => {
    // 6 个 36px 短标签（如 1A/1B/1C...），容器宽 200px：
    // 4 个标签 = 4*36 + 3*4 = 156px，加上 gap(4) + "+2"(36px) = 196px <= 200px
    // 5 个标签 = 5*36 + 4*4 = 196px，加上 gap(4) + "+1"(36px) = 236px > 200px
    const max = computeMaxDisplayedValues({
      availableWidth: 200,
      itemWidths: [36, 36, 36, 36, 36, 36],
      overflowWidthOf,
      gap: 4,
    })
    assert.equal(max, 4)
  })

  it('超长标签按 maxPillWidth 上限截断参与计算', () => {
    // 两个 220px 超长标签会被钳制到 140px，但 140 + 4 + 140 = 284 > 200，
    // 而 1 个标签(140) + gap(4) + "+1"(36) = 180 <= 200
    const max = computeMaxDisplayedValues({
      availableWidth: 200,
      itemWidths: [220, 220],
      overflowWidthOf,
      gap: 4,
      maxPillWidth: 140,
    })
    assert.equal(max, 1)
  })

  it('容器极窄连 1 个标签加 +N 都放不下时保底返回 1', () => {
    const max = computeMaxDisplayedValues({
      availableWidth: 80,
      itemWidths: [100, 100, 100],
      overflowWidthOf,
      gap: 4,
    })
    assert.equal(max, 1)
  })

  it('容器尚未测量出有效宽度时返回回退值，空数组或单项返回 1', () => {
    assert.equal(
      computeMaxDisplayedValues({
        availableWidth: 0,
        itemWidths: [40, 40, 40],
        overflowWidthOf,
      }),
      2,
    )
    assert.equal(
      computeMaxDisplayedValues({
        availableWidth: 200,
        itemWidths: [],
        overflowWidthOf,
      }),
      1,
    )
    assert.equal(
      computeMaxDisplayedValues({
        availableWidth: 200,
        itemWidths: [60],
        overflowWidthOf,
      }),
      1,
    )
  })
})
