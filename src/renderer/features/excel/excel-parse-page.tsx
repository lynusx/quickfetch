import { useEffect } from 'react'
import { Box, Transition } from '@mantine/core'

import { HelpTip } from '@/components/help-tip/help-tip'
import { PageShell } from '@/components/page-shell/page-shell'
import { useSettingsStore } from '@/features/settings/settingsStore'
import ExcelHistoryPanel from './components/excel-history-panel'
import ExcelUploadZone from './components/excel-upload-zone'
import ExcelViewer from './components/excel-viewer'
import WorkbookHeaderBar from './components/workbook-header-bar'
import { useExcelSessionStore } from './stores/excelSessionStore'

const ExcelParsePage = () => {
  const hasFile = useExcelSessionStore((state) => Boolean(state.file))
  const loadSettings = useSettingsStore((state) => state.load)

  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  return (
    <PageShell
      title="Excel 解析"
      help={
        <HelpTip title="Excel 解析说明">
          目标工作表按设备ID分组统计。可按线别、不良项与工序筛选后复制到剪贴板，或导出为带样式的
          .xlsx
        </HelpTip>
      }
      actions={
        <>
          <Transition mounted={hasFile} transition="fade" duration={150}>
            {(styles) => (
              <Box style={{ ...styles, minWidth: 0 }}>
                <WorkbookHeaderBar />
              </Box>
            )}
          </Transition>
          <ExcelHistoryPanel />
        </>
      }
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
