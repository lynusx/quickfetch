// 获取班次信息
export const getShiftInfo = (timestamp: Date) => {
  const date = new Date(timestamp)
  const hour = date.getHours()
  const minute = date.getMinutes()

  // 1. 确定班次和日期
  // 白班：8:30-20:30（包含8:30，不包含20:30），夜班：20:30-8:30（包含20:30，不包含8:30）
  const isDayShift =
    (hour > 8 && hour < 20) ||
    (hour === 8 && minute >= 30) ||
    (hour === 20 && minute < 30)

  const shift: '白班' | '夜班' = isDayShift ? '白班' : '夜班'

  // 计算日期（跨天处理）
  const baseData = new Date(date)
  if (!isDayShift && (hour < 8 || (hour === 8 && minute < 30))) {
    baseData.setDate(baseData.getDate() - 1) // 跨天处理
  }
  const dateStr = formatDate(baseData)

  // 2. 计算整点数组
  const hoursArray = getShiftHours(shift, hour, minute)

  return { shift, date: dateStr, times: hoursArray }
}

// 格式化日期为 YYYYMMDD
const formatDate = (date: Date) => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}${month}${day}`
}

// 计算班次对应的小时数组
const getShiftHours = (
  shift: '白班' | '夜班',
  currentHour: number,
  currentMinute: number,
) => {
  if (shift === '白班') {
    const endHour = currentHour < 20 ? currentHour : 19 // 20点整是下班点，只取到19
    return generateHourRange(8, endHour)
  }

  // 夜班处理
  if (currentHour >= 20) {
    return generateHourRange(20, currentHour)
  }

  // 跨天夜班：前一天20-23 + 当天0-当前小时
  return [
    ...generateHourRange(20, 23),
    ...generateHourRange(
      0,
      currentHour === 8 && currentMinute < 30 ? 7 : currentHour,
    ),
  ]
}

// 生成小时范围数组
const generateHourRange = (start: number, end: number) => {
  return Array.from({ length: end - start + 1 }, (_, i) => String(start + i))
}

// 获取所有的可选时间（用于手动选择）
export const getAllAvailableTimes = (shift: '白班' | '夜班') => {
  if (shift === '白班') {
    return generateHourRange(8, 19)
  } else {
    return [...generateHourRange(20, 23), ...generateHourRange(0, 7)]
  }
}

/**
 * 补零版时段：利珀的时段目录是 08、09、00 这种两位写法。
 *
 * 只影响展示和请求用的取值，不动 getShiftInfo 那套跨天判断 ——
 * 那里要拿真实时刻做比较，补零反而容易出错。
 */
const padHour = (hour: number): string => String(hour).padStart(2, '0')

export const getAllPaddedTimes = (shift: '白班' | '夜班') => {
  const hours =
    shift === '白班'
      ? Array.from({ length: 12 }, (_, i) => 8 + i)
      : [
          ...Array.from({ length: 4 }, (_, i) => 20 + i),
          ...Array.from({ length: 8 }, (_, i) => i),
        ]

  return hours.map(padHour)
}

const KB = 1024
const MB = 1024 * KB
const GB = 1024 * MB

/**
 * 统一文件体积格式化：依次使用 KB、M、G，固定保留两位小数。
 * 小于 10 字节的非零文件显示 `<0.01 KB`，避免出现 `0.00 KB` 或 `Bytes` 混排。
 */
export const formatFileSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.00 KB'
  if (bytes >= GB) return `${(bytes / GB).toFixed(2)} G`
  if (bytes >= MB) return `${(bytes / MB).toFixed(2)} M`
  const kb = bytes / KB
  if (kb < 0.01) return '<0.01 KB'
  return `${kb.toFixed(2)} KB`
}

/** 传输速率格式化：固定两位小数，使用 KB/s、MB/s、GB/s */
export const formatTransferSpeed = (bytesPerSecond: number): string => {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0.00 KB/s'
  if (bytesPerSecond >= GB) return `${(bytesPerSecond / GB).toFixed(2)} GB/s`
  if (bytesPerSecond >= MB) return `${(bytesPerSecond / MB).toFixed(2)} MB/s`
  return `${(bytesPerSecond / KB).toFixed(2)} KB/s`
}

/** 毫秒转可读耗时：<1s 显示毫秒，<1min 保留一位小数秒，再长按分秒展示 */
export const formatDuration = (ms: number): string => {
  if (ms < 1000) return `${ms} 毫秒`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} 秒`

  const totalSeconds = Math.round(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60

  return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`
}

/** 完成时刻：HH:mm；跨天时补上日期，避免「预计 02:10 完成」看不出是哪天 */
export const formatClockTime = (timestamp: number): string => {
  const date = new Date(timestamp)
  const now = new Date()
  const clock = `${String(date.getHours()).padStart(2, '0')}:${String(
    date.getMinutes(),
  ).padStart(2, '0')}`
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()

  return sameDay
    ? clock
    : `${date.getMonth() + 1}月${date.getDate()}日 ${clock}`
}

/** 剩余时间：超过一分钟按分秒展示，避免「预计 143 秒」这种不好读的数字 */
export const formatEta = (ms: number | null): string | null => {
  if (ms === null || !Number.isFinite(ms)) return null
  if (ms <= 0) return '即将完成'
  if (ms < 60_000) return `约 ${Math.max(1, Math.round(ms / 1000))} 秒`

  const minutes = Math.floor(ms / 60_000)
  const seconds = Math.round((ms % 60_000) / 1000)

  return seconds > 0 ? `约 ${minutes} 分 ${seconds} 秒` : `约 ${minutes} 分`
}
