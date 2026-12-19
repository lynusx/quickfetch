import { FileSpreadsheet, X } from 'lucide-react'

import { TopbarPill } from '@/components/topbar-pill'

import { useExcelUpload } from '../hooks/useExcelUpload'
import { useExcelSessionStore } from '../stores/excelSessionStore'

/**
 * Excel 解析页顶栏中段的工作簿胶囊（展示当前工作簿名，点击直接唤起文件选择框替换，分段菜单提供关闭当前文件）。
 */
export const WorkbookCenterPill = () => {
  const displayName = useExcelSessionStore((state) =>
    state.file ? (state.file.customName ?? state.file.name) : null,
  )
  const isProcess = useExcelSessionStore((state) => state.isProcess)
  const clearWorkbook = useExcelSessionStore((state) => state.clearWorkbook)
  const { pickFile } = useExcelUpload()

  if (!displayName) return null

  return (
    <TopbarPill
      icon={<FileSpreadsheet size={14} strokeWidth={1.75} />}
      label={isProcess ? '解析中…' : displayName}
      actionHint="点击选择新文件"
      loading={isProcess}
      loadingHint="正在解析工作簿…"
      onClick={() => void pickFile()}
      menu={{
        ariaLabel: '工作簿操作',
        tooltip: '更多操作',
        items: [
          {
            key: 'close',
            label: '关闭当前文件',
            icon: <X size={14} strokeWidth={1.75} />,
            color: 'red',
            onClick: clearWorkbook,
          },
        ],
      }}
    />
  )
}
