import { HelpTip } from '@/components/help-tip/help-tip'
import { PageShell } from '@/components/page-shell/page-shell'
import ExcelUploadZone from './components/excel-upload-zone'
import ExcelViewer from './components/excel-viewer'
import WorkbookHeaderBar from './components/workbook-header-bar'
import { MAX_EXCEL_SIZE_LABEL } from './constants'
import { useExcelStore } from './stores/excelStore'

const ExcelParsePage = () => {
  const file = useExcelStore((state) => state.file)

  return (
    <PageShell
      title="Excel 解析"
      help={
        <HelpTip title="Excel 解析说明">
          拖拽或选择单个 .xlsx / .xls 文件（最大 {MAX_EXCEL_SIZE_LABEL}
          ），选择目标工作表按设备 ID
          分组统计；可按线别与不良项筛选后复制到剪贴板或导出为 xlsx 文件。
        </HelpTip>
      }
      actions={file ? <WorkbookHeaderBar /> : undefined}
      fillViewport={Boolean(file)}
    >
      {file ? <ExcelViewer /> : <ExcelUploadZone />}
    </PageShell>
  )
}

export default ExcelParsePage
