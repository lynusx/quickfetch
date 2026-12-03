import { useEffect, useRef, useState } from 'react'
import { TextInput } from '@mantine/core'

import { HISTORY_NAME_MAX_LENGTH } from '@shared/historyLimit'

interface HistoryRenameInputProps {
  initialValue: string
  placeholder: string
  disabled?: boolean
  onCommit: (nextValue: string) => void
  onCancel: () => void
}

/**
 * 历史抽屉行内重命名输入框（扫描历史与 Excel 解析历史共用）。
 *
 * 自动聚焦并全选；Enter 或失焦提交，Esc 取消；兼容中文输入法回车选词。
 */
export const HistoryRenameInput = ({
  initialValue,
  placeholder,
  disabled,
  onCommit,
  onCancel,
}: HistoryRenameInputProps) => {
  const [value, setValue] = useState(initialValue)
  const inputRef = useRef<HTMLInputElement>(null)
  const doneRef = useRef(false)

  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    input.select()
  }, [])

  const finishCommit = () => {
    if (doneRef.current) return
    doneRef.current = true
    onCommit(value)
  }

  const finishCancel = () => {
    if (doneRef.current) return
    doneRef.current = true
    onCancel()
  }

  return (
    <TextInput
      ref={inputRef}
      size="xs"
      value={value}
      disabled={disabled}
      maxLength={HISTORY_NAME_MAX_LENGTH}
      placeholder={placeholder}
      aria-label="重命名历史记录"
      onChange={(event) => setValue(event.currentTarget.value)}
      onClick={(event) => event.stopPropagation()}
      onBlur={finishCommit}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') {
          event.preventDefault()
          finishCommit()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          finishCancel()
        }
      }}
    />
  )
}
