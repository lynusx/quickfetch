import { join } from 'node:path'

import { logger } from '../log'
import { DEFAULT_TIMEOUT_MS, readDirSafe } from './fsx'
import type { DirReadResult, DirReadStatus, ScanFs } from './fsx'

/**
 * LXT/PL 共享名探测的共同部分。
 *
 * 两个类别真正相同的只有：
 * 1. 先读共享根、再读固定子目录的两步探测（区分「没认证」与「没这个目录」）
 * 2. 任务日期 + 近 30 天的日期窗口判断
 * 3. 网络闪断重试一次（同主机多候选全不可达时只重试首候选探活，避免死机台放大超时）
 *
 * 候选名、tie-break、path shape 与展示 segments 仍由各自 resolver 拥有。
 * 这里直接复用 `ScanFs['readDir']` seam，不再维护第二套目录读取接口。
 */

export const PROBE_TIMEOUT_MS = 8_000
/** 共享根已确认可达后，子目录（如含数百日期目录的 Matting）给足标准读取超时，避免大目录被短探测超时误杀 */
export const PROBE_CHILD_TIMEOUT_MS = DEFAULT_TIMEOUT_MS
export const RECENT_DAYS = 30
export const DAY_MS = 86_400_000

const RETRY_DELAY_MS = 600

export type DirectoryReader = ScanFs['readDir']

export type DateParser = (value: string) => number | null

/** 校验并构造 UTC 零点时间戳，避免非法日期被 Date.UTC 静默进位 */
export const parseCalendarDate = (
  year: number,
  month: number,
  day: number,
): number | null => {
  const stamp = Date.UTC(year, month - 1, day)
  const date = new Date(stamp)
  const valid =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day

  return valid ? stamp : null
}

/**
 * 探测专用读取：网络闪断时再试一次。
 *
 * 首次连某台机器的共享要先做 SMB 会话协商，慢起来十几秒很常见；
 * 一次超时就判「没接专用内网」会把整批机台带偏，所以重试一次再下结论。
 */
export const probeSharePath = async (
  path: string,
  read: DirectoryReader = readDirSafe,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<DirReadResult> => {
  const first = await read(path, { timeoutMs })

  if (first.status !== 'unreachable') return first

  logger.debug('resolver', 'probe.retry', {
    path,
    status: first.status,
    code: first.code,
    elapsedMs: first.elapsedMs,
    error: first.raw,
  })

  await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))

  const second = await read(path, { timeoutMs })

  logger.debug('resolver', 'probe.retry.result', {
    path,
    status: second.status,
    code: second.code,
    elapsedMs: second.elapsedMs,
    error: second.raw,
  })

  return second
}

export interface ShareCandidateInput<Share extends string> {
  host: string
  share: Share
  /** 共享根下的固定子目录，如力禧特的 A-01-B、利珀的 Matting */
  child: string
  /** 本次扫描日期，格式由 parseDate 决定 */
  taskDate: string
  parseDate: DateParser
  /** 多个候选的优先级，力禧特不需要，利珀用 */
  order?: number
  /** 首候选命中任务日期时是否提前短路后续候选（利珀多候选按优先级短路，力禧特双候选保持全探择优） */
  shortCircuitOnTaskDate?: boolean
  read?: DirectoryReader
}

export interface ShareCandidate<Share extends string> {
  share: Share
  order: number
  status: DirReadStatus
  /** 共享根单独一次的读取状态；它才是判「没认证」的依据 */
  rootStatus: DirReadStatus
  hasTaskDate: boolean
  hasRecentDate: boolean
}

const buildCandidate = <Share extends string>(
  input: ShareCandidateInput<Share>,
  rootStatus: DirReadStatus,
  result: DirReadResult,
): ShareCandidate<Share> => {
  const { share, taskDate, parseDate, order = 0 } = input
  const dates = result.status === 'ok' ? result.dirs : []
  const taskStamp = parseDate(taskDate)
  const floor = taskStamp === null ? null : taskStamp - RECENT_DAYS * DAY_MS
  const hasTaskDate =
    taskStamp !== null && dates.some((name) => parseDate(name) === taskStamp)
  const hasRecentDate =
    taskStamp !== null &&
    floor !== null &&
    dates.some((name) => {
      const stamp = parseDate(name)
      return stamp !== null && stamp >= floor && stamp <= taskStamp
    })

  return {
    share,
    order,
    status: result.status,
    rootStatus,
    hasTaskDate,
    hasRecentDate,
  }
}

export const readShareCandidate = async <Share extends string>(
  input: ShareCandidateInput<Share>,
): Promise<ShareCandidate<Share>> => {
  const { host, share, child, read = readDirSafe } = input

  const root = await probeSharePath(join(host, share), read, PROBE_TIMEOUT_MS)
  const result =
    root.status === 'ok'
      ? await probeSharePath(
          join(host, share, child),
          read,
          PROBE_CHILD_TIMEOUT_MS,
        )
      : { ...root, dirs: [] as string[] }

  return buildCandidate(input, root.status, result)
}

/**
 * 按候选顺序受控探测同一主机上的多个候选共享：
 * 1. 逐个候选串行探测，不在同一台机上瞬间并发丢出 4 个 SMB 请求冲垮 libuv 线程池；
 * 2. 若首个候选经过重试后仍为 `unreachable`（主机网络不通），立即短路其余候选，避免死机台成倍放大超时；
 * 3. 若调用方启用 `shortCircuitOnTaskDate`（如利珀优先级列表），一旦当前高优先级候选已包含本次任务日期，立即采信返回，不再对不存在的备用共享名发无效 SMB 请求。
 */
export const probeShareCandidates = async <Share extends string>(
  inputs: readonly ShareCandidateInput<Share>[],
): Promise<ShareCandidate<Share>[]> => {
  if (!inputs.length) return []
  if (inputs.length === 1) return [await readShareCandidate(inputs[0])]

  const results: ShareCandidate<Share>[] = []

  for (let index = 0; index < inputs.length; index += 1) {
    const input = inputs[index]
    const candidate = await readShareCandidate(input)
    results.push(candidate)

    // 首候选确认主机网络不可达：其余同主机候选无需再探，直接复制不可达状态
    if (index === 0 && candidate.rootStatus === 'unreachable') {
      for (const rest of inputs.slice(1)) {
        results.push({
          share: rest.share,
          order: rest.order ?? 0,
          status: 'unreachable',
          rootStatus: 'unreachable',
          hasTaskDate: false,
          hasRecentDate: false,
        })
      }
      break
    }

    if (
      input.shortCircuitOnTaskDate &&
      candidate.status === 'ok' &&
      candidate.hasTaskDate
    ) {
      break
    }
  }

  return results
}
