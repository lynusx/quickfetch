import { toNamespacedPath } from 'node:path'

/**
 * Windows 传统路径 API 限制 260 字符，网络盘上的实际路径很容易接近这个上限
 * （共享名 + 机台 + 日期 + 班次 + 时段 + 类型 + 设备生成的图片名）。
 * 超过阈值时使用 Node 原生 `toNamespacedPath` 规范化并补 `\\?\` / `\\?\UNC\` 前缀，
 * 自动处理正斜杠与相对段；其余平台原样返回。
 */
const LONG_PATH_THRESHOLD = 240

export const toFsPath = (path: string): string => {
  if (process.platform !== 'win32') return path
  if (path.length < LONG_PATH_THRESHOLD) return path

  return toNamespacedPath(path)
}
