import { FileSpreadsheet, TriangleAlert, Upload, X } from 'lucide-react'
import { Alert, Box, Button, Center, Stack, Text, ThemeIcon } from '@mantine/core'
import { Dropzone, MIME_TYPES } from '@mantine/dropzone'

import { useExcelUpload } from '../hooks/useExcelUpload'
import { MAX_EXCEL_SIZE_BYTES, MAX_EXCEL_SIZE_LABEL } from '../constants'

const EXCEL_MIME_TYPES = [MIME_TYPES.xlsx, MIME_TYPES.xls]

/**
 * 未加载工作簿时的居中上传引导卡（基于 Mantine Dropzone）。
 */
const ExcelUploadZone = () => {
  const { isProcess, uploadError, uploadFile } = useExcelUpload()

  return (
    <Center style={{ flex: 1 }} pt="md" pb="xl">
      <Stack gap="sm" w="100%" maw={560}>
        <Dropzone
          accept={EXCEL_MIME_TYPES}
          maxSize={MAX_EXCEL_SIZE_BYTES}
          multiple={false}
          loading={isProcess}
          radius="md"
          py={48}
          px="xl"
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
          <Stack
            align="center"
            justify="center"
            gap="sm"
            style={{ pointerEvents: 'none' }}
          >
            <Dropzone.Accept>
              <ThemeIcon variant="light" size={48} radius="md">
                <Upload size={24} strokeWidth={1.75} />
              </ThemeIcon>
            </Dropzone.Accept>
            <Dropzone.Reject>
              <ThemeIcon variant="light" color="red" size={48} radius="md">
                <X size={24} strokeWidth={1.75} />
              </ThemeIcon>
            </Dropzone.Reject>
            <Dropzone.Idle>
              <ThemeIcon variant="light" size={48} radius="md">
                <FileSpreadsheet size={24} strokeWidth={1.75} />
              </ThemeIcon>
            </Dropzone.Idle>

            <Stack align="center" gap={4}>
              <Text fz="md" fw={500} ta="center">
                {isProcess ? '正在解析 Excel 文件…' : '拖拽或选择 Excel 文件'}
              </Text>
              <Text fz="sm" c="dimmed" ta="center">
                支持 .xlsx、.xls，最大 {MAX_EXCEL_SIZE_LABEL}
              </Text>
            </Stack>

            <Box mt={4}>
              <Button
                type="button"
                tabIndex={-1}
                loading={isProcess}
                leftSection={<Upload size={14} strokeWidth={1.75} />}
              >
                {isProcess ? '解析中…' : '选择 Excel 文件'}
              </Button>
            </Box>
          </Stack>
        </Dropzone>

        {uploadError ? (
          <Alert
            color="red"
            variant="light"
            py="xs"
            role="alert"
            icon={<TriangleAlert size={14} strokeWidth={1.75} />}
          >
            <Text fz="xs">{uploadError}</Text>
          </Alert>
        ) : null}
      </Stack>
    </Center>
  )
}

export default ExcelUploadZone
