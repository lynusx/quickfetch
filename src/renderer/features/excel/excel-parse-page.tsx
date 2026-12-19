import { Box } from '@mantine/core'

import { PageShell } from '@/components/page-shell/page-shell'
import ExcelHistoryPanel from './components/excel-history-panel'
import ExcelUploadZone from './components/excel-upload-zone'
import ExcelViewer from './components/excel-viewer'
import { WorkbookCenterPill } from './components/workbook-header-bar'
import { useExcelSessionStore } from './stores/excelSessionStore'

const ExcelParsePage = () => {
  const hasFile = useExcelSessionStore((state) => Boolean(state.file))

  return (
    <PageShell
      title="Excel 解析"
      center={hasFile ? <WorkbookCenterPill /> : null}
      actions={<ExcelHistoryPanel />}
      fillViewport
    >
      <Box
        key={hasFile ? 'viewer' : 'upload'}
        className="app-panel-enter"
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {hasFile ? <ExcelViewer /> : <ExcelUploadZone />}
      </Box>
    </PageShell>
  )
}

export default ExcelParsePage
