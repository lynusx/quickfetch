import { useDeferredValue, useState } from 'react'

import { getTreeSelectClassNames } from './tree-select-class-names'

/**
 * 统一管理 TreeSelect 的展开节点、搜索词（延迟派生防大树输入卡顿）与紧凑单行 classNames 计算。
 */
export const useTreeSelectState = (
  hasValue: boolean,
  initialExpanded: string[] = [],
) => {
  const [expandedValues, setExpandedValues] =
    useState<string[]>(initialExpanded)
  const [searchValue, setSearchValue] = useState('')
  const deferredSearch = useDeferredValue(searchValue)
  const treeClassNames = getTreeSelectClassNames(
    hasValue,
    deferredSearch.length > 0,
  )

  return {
    expandedValues,
    setExpandedValues,
    searchValue,
    deferredSearch,
    setSearchValue,
    treeClassNames,
  }
}
