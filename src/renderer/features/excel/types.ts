export interface ExcelFile {
  id: string
  file?: File
  name: string
  /** 用户自定义的历史名称；未重命名时为 undefined */
  customName?: string
  size: string
  uploadTime: string
  status: 'processing' | 'completed' | 'error'
  sheets: ExcelSheet[]
  error?: Error
}

export interface ExcelSheet {
  name: string
  data: (string | number | null)[][]
  rowCount: number
  colCount: number
}
