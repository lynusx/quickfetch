import { useState } from 'react'

import { getTreeSelectClassNames } from './tree-select-class-names'

/**
 * 统一管理 TreeSelect 的展开节点、搜索词与紧凑单行 classNames 计算。
 */
export const useTreeSelectState = (
  hasValue: boolean,
  initialExpanded: string[] = [],
) => {
  const [expandedValues, setExpandedValues] =
    useState<string[]>(initialExpanded)
  const [searchValue, setSearchValue] = useState('')
  const treeClassNames = getTreeSelectClassNames(
    hasValue,
    searchValue.length > 0,
  )

  return {
    expandedValues,
    setExpandedValues,
    searchValue,
    setSearchValue,
    treeClassNames,
  }
}
