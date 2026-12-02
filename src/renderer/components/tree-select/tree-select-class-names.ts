import { cn } from '@/lib/utils'
import classes from './tree-select.module.css'

/**
 * 统一 TreeSelect / MultiSelect 的单行紧凑 Pill 与搜索输入类名计算。
 */
export const getTreeSelectClassNames = (
  hasValue: boolean,
  isSearching: boolean,
) => ({
  pillsList: cn(
    classes.treePillsList,
    hasValue && !isSearching && classes.treePillsListFilled,
    isSearching && classes.treePillsListSearching,
  ),
  inputField: cn(
    classes.treeInputField,
    hasValue && !isSearching && classes.treeInputFieldCompact,
  ),
})
