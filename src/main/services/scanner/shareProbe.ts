import { join } from 'node:path'

import { logger } from '../log'
import { readDirSafe } from './fsx'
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
): Promise<DirReadResult> => {
  const first = await read(path, { timeoutMs: PROBE_TIMEOUT_MS })

  if (first.status !== 'unreachable') return first

  logger.debug('resolver', 'probe.retry', {
    path,
    status: first.status,
    code: first.code,
    elapsedMs: first.elapsedMs,
    error: first.raw,
  })

  await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))

  const second = await read(path, { timeoutMs: PROBE_TIMEOUT_MS })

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

  const root = await probeSharePath(join(host, share), read)
  const result =
    root.status === 'ok'
      ? await probeSharePath(join(host, share, child), read)
      : { ...root, dirs: [] as string[] }

  return buildCandidate(input, root.status, result)
}

/**
 * 批量探测同一主机上的多个候选共享：
 * 首轮并行探各候选共享根；若全部 `unreachable`，只对首候选做一次复探以确认
 * 主机是否恢复，仍不可达则直接短路其余候选，避免死机台按候选数成倍放大超时。
 */
export const probeShareCandidates = async <Share extends string>(
  inputs: readonly ShareCandidateInput<Share>[],
): Promise<ShareCandidate<Share>[]> => {
  if (!inputs.length) return []
  if (inputs.length === 1) return [await readShareCandidate(inputs[0])]

  const firstRoots = await Promise.all(
    inputs.map((input) =>
      (input.read ?? readDirSafe)(join(input.host, input.share), {
        timeoutMs: PROBE_TIMEOUT_MS,
      }),
    ),
  )

  // 若同一主机上所有候选首轮都不可达，只复探第一个候选确认主机存活
  if (firstRoots.every((root) => root.status === 'unreachable')) {
    const firstInput = inputs[0]
    const firstPath = join(firstInput.host, firstInput.share)
    const firstRead = firstInput.read ?? readDirSafe

    logger.debug('resolver', 'probe.retry', {
      path: firstPath,
      status: firstRoots[0].status,
      code: firstRoots[0].code,
      elapsedMs: firstRoots[0].elapsedMs,
      error: firstRoots[0].raw,
    })

    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))

    const retriedFirst = await firstRead(firstPath, {
      timeoutMs: PROBE_TIMEOUT_MS,
    })

    logger.debug('resolver', 'probe.retry.result', {
      path: firstPath,
      status: retriedFirst.status,
      code: retriedFirst.code,
      elapsedMs: retriedFirst.elapsedMs,
      error: retriedFirst.raw,
    })

    if (retriedFirst.status === 'unreachable') {
      return inputs.map((input, index) => {
        const root = index === 0 ? retriedFirst : firstRoots[index]
        return buildCandidate(input, root.status, {
          ...root,
          dirs: [] as string[],
        })
      })
    }

    // 主机已恢复：首候选直接用复探结果，其余候选正常走单次复探
    const restRoots = await Promise.all(
      inputs.slice(1).map((input) =>
        (input.read ?? readDirSafe)(join(input.host, input.share), {
          timeoutMs: PROBE_TIMEOUT_MS,
        }),
      ),
    )

    const allRoots = [retriedFirst, ...restRoots]
    return Promise.all(
      inputs.map(async (input, index) => {
        const root = allRoots[index]
        const read = input.read ?? readDirSafe
        const result =
          root.status === 'ok'
            ? await probeSharePath(
                join(input.host, input.share, input.child),
                read,
              )
            : { ...root, dirs: [] as string[] }
        return buildCandidate(input, root.status, result)
      }),
    )
  }

  // 部分候选可达或为非网络错误：各自按原规则完成复探与子目录读取
  return Promise.all(
    inputs.map(async (input, index) => {
      const read = input.read ?? readDirSafe
      let root = firstRoots[index]

      if (root.status === 'unreachable') {
        const rootPath = join(input.host, input.share)
        logger.debug('resolver', 'probe.retry', {
          path: rootPath,
          status: root.status,
          code: root.code,
          elapsedMs: root.elapsedMs,
          error: root.raw,
        })
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
        root = await read(rootPath, { timeoutMs: PROBE_TIMEOUT_MS })
        logger.debug('resolver', 'probe.retry.result', {
          path: rootPath,
          status: root.status,
          code: root.code,
          elapsedMs: root.elapsedMs,
          error: root.raw,
        })
      }

      const result =
        root.status === 'ok'
          ? await probeSharePath(
              join(input.host, input.share, input.child),
              read,
            )
          : { ...root, dirs: [] as string[] }

      return buildCandidate(input, root.status, result)
    }),
  )
}
