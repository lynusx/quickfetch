import { useEffect } from 'react'
import { Box, Transition } from '@mantine/core'

import { HelpTip } from '@/components/help-tip/help-tip'
import { PageShell } from '@/components/page-shell/page-shell'
import { useSettingsStore } from '@/features/settings'
import ExcelHistoryPanel from './components/excel-history-panel'
import ExcelUploadZone from './components/excel-upload-zone'
import ExcelViewer from './components/excel-viewer'
import WorkbookHeaderBar from './components/workbook-header-bar'
import { useExcelStore } from './stores/excelStore'

const ExcelParsePage = () => {
  const file = useExcelStore((state) => state.file)
  const loadSettings = useSettingsStore((state) => state.load)

  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  return (
    <PageShell
      title="Excel 解析"
      help={
        <HelpTip title="Excel 解析说明">
          拖拽或选择单个 .xlsx 文件（不支持旧版 .xls），选择目标工作表按设备 ID
          分组统计；可按线别、不良项与工序筛选后复制到剪贴板或导出为带样式的
          .xlsx 文件。
        </HelpTip>
      }
      actions={
        <>
          <Transition mounted={Boolean(file)} transition="fade" duration={150}>
            {(styles) => (
              <Box style={styles}>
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
        key={file ? 'viewer' : 'upload'}
        className="app-panel-enter"
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {file ? <ExcelViewer /> : <ExcelUploadZone />}
      </Box>
    </PageShell>
  )
}

export default ExcelParsePage
