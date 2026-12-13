import { FileSpreadsheet, X } from 'lucide-react'
import { Tooltip } from '@mantine/core'

import { TopbarActionButton } from '@/components/topbar-action-button/topbar-action-button'
import { TopbarPill } from '@/components/topbar-pill'

import { useExcelUpload } from '../hooks/useExcelUpload'
import { useExcelSessionStore } from '../stores/excelSessionStore'

/**
 * Excel 解析页顶栏中段的工作簿胶囊（展示当前工作簿名，悬停可看全文，点击直接唤起文件选择框替换）。
 */
export const WorkbookCenterPill = () => {
  const file = useExcelSessionStore((state) => state.file)
  const isProcess = useExcelSessionStore((state) => state.isProcess)
  const { pickFile } = useExcelUpload()

  if (!file) return null

  const displayName = file.customName ?? file.name

  return (
    <TopbarPill
      icon={<FileSpreadsheet size={14} strokeWidth={1.75} />}
      label={isProcess ? '解析中…' : displayName}
      fullText={displayName}
      actionHint="点击选择新文件"
      loading={isProcess}
      loadingHint="正在解析工作簿…"
      onClick={() => void pickFile()}
    />
  )
}

/**
 * Excel 解析页顶栏右侧的「关闭当前文件」图标按钮。
 */
export const WorkbookCloseButton = () => {
  const hasFile = useExcelSessionStore((state) => state.file !== null)
  const isProcess = useExcelSessionStore((state) => state.isProcess)
  const clearWorkbook = useExcelSessionStore((state) => state.clearWorkbook)

  if (!hasFile) return null

  return (
    <Tooltip label={isProcess ? '正在解析工作簿…' : '关闭当前文件'}>
      <TopbarActionButton
        disabled={isProcess}
        aria-label="关闭当前文件"
        className="app-fade-enter"
        onClick={clearWorkbook}
      >
        <X size={16} strokeWidth={1.75} />
      </TopbarActionButton>
    </Tooltip>
  )
}
