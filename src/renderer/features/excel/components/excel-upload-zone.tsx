import { FileSpreadsheet, TriangleAlert, Upload, X } from 'lucide-react'
import {
  Alert,
  Box,
  Button,
  Center,
  Collapse,
  EmptyState,
  Stack,
  Text,
} from '@mantine/core'
import { Dropzone, MIME_TYPES } from '@mantine/dropzone'

import { MAX_EXCEL_SIZE_BYTES, MAX_EXCEL_SIZE_LABEL } from '../constants'
import classes from '../excel.module.css'
import { useExcelUpload } from '../hooks/useExcelUpload'

const EXCEL_MIME_TYPES = [MIME_TYPES.xlsx, MIME_TYPES.xls]

/**
 * 未加载工作簿时的全视口大画布上传引导态（Dropzone + EmptyState）。
 */
const ExcelUploadZone = () => {
  const { isProcess, uploadError, uploadFile } = useExcelUpload()

  return (
    <Stack gap={0} style={{ flex: 1, minHeight: 0 }}>
      <Dropzone
        accept={EXCEL_MIME_TYPES}
        maxSize={MAX_EXCEL_SIZE_BYTES}
        multiple={false}
        loading={isProcess}
        radius="md"
        classNames={{
          root: classes.uploadDropzone,
          inner: classes.uploadDropzoneInner,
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
        aria-label="选择或拖拽 Excel 文件"
      >
        <Center p="xl" style={{ flex: 1, minHeight: 0, pointerEvents: 'none' }}>
          <Dropzone.Accept>
            <EmptyState
              size="md"
              variant="light"
              icon={<Upload strokeWidth={1.5} />}
              title="释放以上传 Excel 文件"
              description={`支持 .xlsx、.xls，最大 ${MAX_EXCEL_SIZE_LABEL}`}
            />
          </Dropzone.Accept>

          <Dropzone.Reject>
            <EmptyState
              size="md"
              variant="light"
              color="red"
              icon={<X strokeWidth={1.5} />}
              title="不支持该文件"
              description={`请选择 .xlsx 或 .xls 文件，且不超过 ${MAX_EXCEL_SIZE_LABEL}`}
            />
          </Dropzone.Reject>

          <Dropzone.Idle>
            <EmptyState
              size="md"
              variant="light"
              icon={<FileSpreadsheet strokeWidth={1.5} />}
              title={
                isProcess ? '正在解析 Excel 文件…' : '拖拽或选择 Excel 文件'
              }
              description={`支持 .xlsx、.xls，最大 ${MAX_EXCEL_SIZE_LABEL}`}
            >
              <EmptyState.Actions>
                <Button
                  type="button"
                  tabIndex={-1}
                  loading={isProcess}
                  leftSection={<Upload size={14} strokeWidth={1.75} />}
                >
                  {isProcess ? '解析中…' : '选择 Excel 文件'}
                </Button>
              </EmptyState.Actions>
            </EmptyState>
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
  )
}

export default ExcelUploadZone
