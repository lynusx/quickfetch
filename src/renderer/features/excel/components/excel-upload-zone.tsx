import { TriangleAlert, Upload, X } from 'lucide-react'
import {
  Alert,
  Box,
  Center,
  Collapse,
  EmptyState,
  Stack,
  Text,
} from '@mantine/core'
import { Dropzone, MIME_TYPES } from '@mantine/dropzone'

import classes from '../excel.module.css'
import { useExcelUpload } from '../hooks/useExcelUpload'

const EXCEL_MIME_TYPES = [MIME_TYPES.xlsx]

/**
 * 未加载工作簿时的居中上传引导卡片（Dropzone + EmptyState）。
 * 整个区域同时支持点击弹窗选文件、拖拽上传与键盘 Enter/Space 触发。
 */
const ExcelUploadZone = () => {
  const { isProcess, uploadError, uploadFile, pickFile } = useExcelUpload()

  return (
    <Box className={classes.uploadStage}>
      <Stack gap={0} className={classes.uploadCard}>
        <Dropzone
          loading={isProcess}
          accept={EXCEL_MIME_TYPES}
          multiple={false}
          activateOnClick={false}
          radius="md"
          tabIndex={0}
          role="button"
          classNames={{
            root: classes.uploadDropzone,
            inner: classes.uploadDropzoneInner,
          }}
          onClick={() => {
            void pickFile()
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              void pickFile()
            }
          }}
          onDrop={(files) => {
            if (files.length > 0) {
              void uploadFile(files[0])
            }
          }}
          onReject={(rejections) => {
            const first = rejections[0]
            if (first?.file) {
              void uploadFile(first.file)
            }
          }}
          aria-label="点击或拖拽文件到这里"
        >
          <Center p="xl" style={{ pointerEvents: 'none' }}>
            <Dropzone.Accept>
              <EmptyState
                size="md"
                variant="light"
                icon={<Upload strokeWidth={1.5} />}
                title="释放以上传 Excel 文件"
                description="仅支持单个 .xlsx 文件，默认打开文件的第一个工作表"
              />
            </Dropzone.Accept>

            <Dropzone.Reject>
              <EmptyState
                size="md"
                variant="light"
                color="red"
                icon={<X strokeWidth={1.5} />}
                title="不支持该文件"
                description="请选择 .xlsx 文件（不支持旧版 .xls）"
              />
            </Dropzone.Reject>

            <Dropzone.Idle>
              <EmptyState
                size="md"
                variant="light"
                icon={<Upload strokeWidth={1.5} />}
                title="点击或拖拽文件到这里"
                description="仅支持单个 .xlsx 文件，默认打开文件的第一个工作表"
              />
            </Dropzone.Idle>
          </Center>
        </Dropzone>

        <Collapse
          expanded={Boolean(uploadError)}
          keepMounted={false}
          transitionDuration={160}
          style={{ flexShrink: 0 }}
        >
          {uploadError ? (
            <Box pt="sm">
              <Alert
                color="red"
                variant="light"
                py="xs"
                role="alert"
                icon={<TriangleAlert size={14} strokeWidth={1.75} />}
              >
                <Text fz="xs">{uploadError}</Text>
              </Alert>
            </Box>
          ) : null}
        </Collapse>
      </Stack>
    </Box>
  )
}

export default ExcelUploadZone
