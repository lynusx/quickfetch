import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

import type {
  CopyFailure,
  CopyPlanPreview,
  CopyProgress,
  CopyTask,
  CopyTaskParams,
  ScanCategory,
  ScannedImage,
} from '../../../shared/ipc'

import { DEFAULT_PREFERENCES, isFinalCopyStatus } from '../../../shared/ipc'
import { normalizeScanCategory } from '../../../shared/scanCategories'
import { createAdaptiveGate } from '../../utils/adaptive'
import type { AdaptiveGate } from '../../utils/adaptive'
import { createLimiter } from '../../utils/limiter'
import type { Limiter } from '../../utils/limiter'
import { extractUncHost, probeUncHostCached } from '../../utils/networkEnv'
import { createTaskLifecycle } from '../../utils/taskLifecycle'
import type { PauseReason, TaskLifecycle } from '../../utils/taskLifecycle'
import { toFsPath } from '../../utils/pathx'
import { logger } from '../log'
import { NETWORK_CODES } from '../scanner/fsx'
import type { FileStatMeta } from '../scanner/fsx'
import { measureImageSizes } from './measure'
import { buildCopyPlan, folderOf, selectCopyImages } from './plan'
import type { PlanItem } from './plan'

// 计划相关的纯函数仍从这里导出，IPC 与测试的 import 路径不变
export {
  buildCopyPlan,
  filterByMachines,
  folderOf,
  machineOf,
  selectCopyImages,
  typeOf,
} from './plan'
export type { CopyPlan, PlanAction, PlanItem } from './plan'

/**
 * 同时打开的文件句柄上限。现场机器 8G 内存，10 路并发复制 +
 * 每个目标先 stat 一次会瞬时占用 20 个句柄，遇到网络盘共享冲突就开始失败，
 * 所以标准档默认 6，并以每批 5 个文件的粒度推进。
 */
export const DEFAULT_COPY_CONCURRENCY = 6

/** 每批复制的文件数：按批推进并在批之间刷新进度、响应暂停 */
export const DEFAULT_COPY_BATCH_SIZE = 5

/**
 * 同一扫描任务是否已有未结束的复制。
 *
 * 复制只按 scanTaskId 互斥，不做全局互斥：不同扫描任务可以并行，
 * 同一任务重试时也不会被自己挡住（重试复用同一个 runner）。
 */
export const isActiveCopyFor = (
  scanTaskId: string,
  task: Pick<CopyTask, 'scanTaskId' | 'status'>,
): boolean => task.scanTaskId === scanTaskId && !isFinalCopyStatus(task.status)

/**
 * 文件之间没有进度事件时，也按秒推一次快照。
 *
 * 一个几百 MB 的文件 copyFile 期间不会回调，如果只在文件完成时 touch，
 * 界面上的「已用 / 剩余 / 预计完成 / 网速」会整段冻住，看起来像卡死。
 */
const PROGRESS_TICK_MS = 1000

/** 实时网速的滑动窗口：只统计最近 5 秒的字节增量 */
const SPEED_WINDOW_MS = 5000
/** 采样间隔：没必要每个 120ms 事件都记一个点 */
const SPEED_SAMPLE_MS = 250

const MANIFEST_NAME = 'source.txt'

export interface CopyLoadOptions {
  concurrency?: number
  batchSize?: number
}

const isAbortError = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AbortError'

/**
 * 滑动窗口测速。
 *
 * 累计平均速度在长任务里几乎不动：刚开始慢、后来快，界面上的数字要很久
 * 才追上；暂停十分钟再继续又会被摊薄。这里只看最近几秒的字节增量。
 *
 * 窗口内不足两个采样点（刚启动、或长时间没有新字节）返回 0，
 * 让界面显示「计算中 / 0」而不是一个过时的旧值。
 */
export class SpeedMeter {
  private samples: { at: number; bytes: number }[] = []
  private last = 0
  private readonly windowMs: number
  private readonly sampleMs: number

  constructor(windowMs = SPEED_WINDOW_MS, sampleMs = SPEED_SAMPLE_MS) {
    this.windowMs = windowMs
    this.sampleMs = sampleMs
  }

  reset(at = Date.now(), bytes = 0): void {
    this.samples = [{ at, bytes }]
    this.last = 0
  }

  value(now: number, bytes: number): number {
    const last = this.samples[this.samples.length - 1]

    if (!last || now - last.at >= this.sampleMs) {
      this.samples.push({ at: now, bytes })
    }

    const cutoff = now - this.windowMs

    while (this.samples.length > 1 && this.samples[0].at < cutoff) {
      this.samples.shift()
    }

    if (this.samples.length < 2) {
      this.last = 0
      return 0
    }

    const first = this.samples[0]
    const span = now - first.at

    if (span <= 0) return this.last

    this.last = Math.max(0, Math.round(((bytes - first.bytes) / span) * 1000))

    return this.last
  }
}

const noopStatFile = async (): Promise<FileStatMeta> => ({})

/** 预检查：让界面在选目录前就能告诉用户会复制多少、建几个文件夹 */
export const planPreview = async (
  images: ScannedImage[],
  params: CopyTaskParams,
  targetDir?: string,
  options?: { skipRemoteStat?: boolean },
): Promise<CopyPlanPreview> => {
  // 计划与执行共用 buildCopyPlan：张数、机台、冲突数都来自同一遍判定
  const plan = await buildCopyPlan({ images, params, targetDir })

  // 体积用于「要复制的机台」标题行，让用户在点开始前就知道这批图多大；
  // 命中缓存的项不再打网络 IO，第一次勾选的代价才是一次 stat。
  // 刻意留在计划之外：执行时要量的只是 action === 'copy' 的项。
  const sizes = await measureImageSizes(
    plan.picked,
    options?.skipRemoteStat ? { statFile: noopStatFile } : undefined,
  )

  return {
    machines: plan.perMachine.map((item) => item.machine),
    total: plan.picked.length,
    perMachine: plan.perMachine,
    folders: plan.folders,
    conflicts: plan.conflicts,
    totalBytes: sizes.totalBytes,
    sizeUnknown: sizes.sizeUnknown,
  }
}

/** 流式复制缓冲区大小（1 MB）：兼顾远程 SMB 吞吐与秒级实时网速上报 */
const COPY_STREAM_HIGH_WATER_MARK = 1024 * 1024

/** 单文件流式复制无任何字节进展的超时阈值（毫秒）：避免中途断网时 Windows SMB 句柄长挂数分钟卡死任务 */
export const DEFAULT_COPY_INACTIVITY_TIMEOUT_MS = 8_000

/** 源目录存在性抽检超时（毫秒） */
const DIR_EXISTS_TIMEOUT_MS = 4_000

/** 连续出现多少次网络层复制中断后自动暂停任务，等待用户恢复网络后无缝续传 */
const COPY_NETWORK_PAUSE_STREAK = 3

export interface CopyFileOptions {
  /** 流式读取每块数据后的字节增量回调，用于大文件传输期间实时刷新网速 */
  onProgress?: (deltaBytes: number) => void
  /** 取消信号：允许在大文件复制中途立即中断并清理临时文件 */
  signal?: AbortSignal
  /** 无任何字节进展的超时（毫秒），默认 8 秒 */
  inactivityTimeoutMs?: number
}

export interface CopyFs {
  copyFile: (
    src: string,
    dest: string,
    options?: CopyFileOptions,
  ) => Promise<void>
  mkdir: (path: string) => Promise<void>
  writeFile: (path: string, data: string) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
  rm: (path: string) => Promise<void>
  statFile?: (path: string, timeoutMs?: number) => Promise<FileStatMeta>
  /**
   * 轻量检查源目录是否存在：
   * - true：目录存在
   * - false：明确不存在（ENOENT / ENOTDIR）
   * - null：权限/网络抖动等不确定状态（放行给后续 copyFile 判定）
   */
  dirExists?: (dir: string) => Promise<boolean | null>
}

const isMissingFsError = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

const isCopyNetworkError = async (
  error: unknown,
  srcPath: string,
): Promise<boolean> => {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code && NETWORK_CODES.has(code)) return true

  // Windows SMB 中途断网或切网时常抛 UNKNOWN (-4094)，通过 TCP 445 短探测辨明是否断网
  if (!code || code === 'UNKNOWN') {
    const uncHost = extractUncHost(srcPath)
    if (uncHost) {
      const reachable = await probeUncHostCached(uncHost, 1_500)
      if (!reachable) return true
    }
  }

  return false
}

const MISSING_SOURCE_REASON = '源文件不存在，可能已被远程清理'

const defaultDirExists = async (dir: string): Promise<boolean | null> => {
  const uncHost = extractUncHost(dir)
  if (uncHost) {
    const reachable = await probeUncHostCached(uncHost, 1_500)
    if (!reachable) return null
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const request = stat(toFsPath(dir))
  request.then(
    () => {},
    () => {},
  )

  try {
    const info = await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(`dir stat timeout: ${dir}`)
          ;(err as NodeJS.ErrnoException).code = 'ETIMEDOUT'
          reject(err)
        }, DIR_EXISTS_TIMEOUT_MS)
      }),
    ])
    return info.isDirectory()
  } catch (error) {
    return isMissingFsError(error) ? false : null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * 1 MB 缓冲流式复制（先写临时文件再原子改名）：
 * 远端 SMB 到本地磁盘无服务端卸载，流式读写与 CopyFileEx 吞吐相当，
 * 同时能实时上报字节进度（大文件途中网速不归零），并在取消、无字节进展超时或断网时立即脱困并清理残片。
 */
export const streamCopyFile = async (
  src: string,
  dest: string,
  options?: CopyFileOptions,
): Promise<void> => {
  const uncHost = extractUncHost(src)
  if (uncHost) {
    const reachable = await probeUncHostCached(uncHost, 1_500)
    if (!reachable) {
      const err = new Error(`网络不可达（TCP 445 探测超时）：${src}`)
      ;(err as NodeJS.ErrnoException).code = 'ETIMEDOUT'
      throw err
    }
  }

  const srcFs = toFsPath(src)
  const destFs = toFsPath(dest)
  const tempDest = `${destFs}.${process.pid}.${crypto.randomUUID()}.part`
  const inactivityTimeoutMs =
    options?.inactivityTimeoutMs ?? DEFAULT_COPY_INACTIVITY_TIMEOUT_MS
  const reader = createReadStream(srcFs, {
    highWaterMark: COPY_STREAM_HIGH_WATER_MARK,
  })
  const writer = createWriteStream(tempDest, {
    highWaterMark: COPY_STREAM_HIGH_WATER_MARK,
  })

  let stallTimer: ReturnType<typeof setTimeout> | undefined
  let rejectStall: ((reason: Error) => void) | null = null

  const resetStallTimer = () => {
    if (stallTimer) clearTimeout(stallTimer)
    if (inactivityTimeoutMs <= 0) return
    stallTimer = setTimeout(() => {
      const err = new Error(
        `读取传输超时（${inactivityTimeoutMs} 毫秒无响应）：${src}`,
      )
      ;(err as NodeJS.ErrnoException).code = 'ETIMEDOUT'
      reader.destroy(err)
      writer.destroy()
      rejectStall?.(err)
    }, inactivityTimeoutMs)
  }

  const stallPromise = new Promise<never>((_, reject) => {
    rejectStall = reject
    resetStallTimer()
  })

  const onAbort = () => {
    const err = new Error('复制已取消')
    err.name = 'AbortError'
    reader.destroy(err)
    writer.destroy()
    rejectStall?.(err)
  }

  if (options?.signal) {
    if (options.signal.aborted) {
      onAbort()
    } else {
      options.signal.addEventListener('abort', onAbort, { once: true })
    }
  }

  reader.on('data', (chunk: string | Buffer) => {
    resetStallTimer()
    const size =
      typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
    if (size > 0) options?.onProgress?.(size)
  })

  try {
    await Promise.race([
      pipeline(reader, writer, { signal: options?.signal }),
      stallPromise,
    ])
    if (stallTimer) clearTimeout(stallTimer)
    await rename(tempDest, destFs)
  } catch (error) {
    if (stallTimer) clearTimeout(stallTimer)
    reader.destroy()
    writer.destroy()
    await rm(tempDest, { force: true }).catch(() => undefined)
    throw error
  } finally {
    if (stallTimer) clearTimeout(stallTimer)
    options?.signal?.removeEventListener('abort', onAbort)
  }
}

const defaultCopyFs: CopyFs = {
  copyFile: streamCopyFile,
  mkdir: async (path) => {
    await mkdir(toFsPath(path), { recursive: true })
  },
  writeFile: (path, data) => writeFile(toFsPath(path), data, 'utf-8'),
  rename: (from, to) => rename(toFsPath(from), toFsPath(to)),
  rm: (path) => rm(toFsPath(path), { force: true }),
  dirExists: defaultDirExists,
}

export interface CopyRunnerOptions {
  scanTaskId: string
  targetDir: string
  params: CopyTaskParams
  images: ScannedImage[]
  emit: (task: CopyTask) => void
  /** 来源扫描类别；主进程 IPC 入口会显式派生，测试可缺省为 el */
  category?: ScanCategory
  load?: CopyLoadOptions
  /** 单文件无进展超时（毫秒），供回归测试缩短等待时间 */
  inactivityTimeoutMs?: number
  /** 可选 stat 注入接缝，供回归测试观测调用次数或模拟离线共享盘 */
  statFile?: (path: string, timeoutMs?: number) => Promise<FileStatMeta>
  /** 内部文件系统 seam：缺省走真实 node:fs/promises，测试可注入内存适配器 */
  fs?: Partial<CopyFs>
}

/**
 * 一次复制任务的执行体。
 *
 * 与扫描任务的差异：复制是逐文件 IO，单个文件失败不该中断整批，
 * 所以失败只记录不抛出；而暂停/取消要在文件之间生效，不能等整批跑完。
 */
export class CopyTaskRunner {
  readonly id = crypto.randomUUID()
  /** 创建时间，任务表按它淘汰最老的已结束任务 */
  readonly createdAt = Date.now()
  scanTaskId: string
  targetDir: string
  readonly category: ScanCategory
  private params: CopyTaskParams

  private readonly source: ScannedImage[]
  private readonly emit: (task: CopyTask) => void
  private readonly fs: CopyFs
  private concurrency: number
  private readonly limiter: Limiter
  private readonly batchSize: number
  private readonly inactivityTimeoutMs: number
  /** 失败率采样器，与扫描共用同一套降档逻辑 */
  private readonly gate: AdaptiveGate

  private error: string | null = null
  private manifestPath: string | null = null

  private plan: PlanItem[] = []
  private cursor = 0
  private copied = 0
  private renamed = 0
  private skipped = 0
  private alreadyExists = 0
  /**
   * 本轮参与判定的图片总数：包含目标已存在、源内重名跳过的项。
   *
   * 不能用 plan.length 当分母：skip-exists 的项不进 plan，但确实处理过了。
   * 早先的公式是「done 含 alreadyExists、total 只算 plan」，全部跳过时会
   * 显示成「已完成 9 / 0 张」。
   */
  private roundTotal = 0
  /** 本轮真正要写盘的文件数 */
  private copyTotal = 0
  private totalBytes = 0
  private copiedBytes = 0
  private failedBytes = 0
  private sizeUnknown = 0
  private failures: CopyFailure[] = []
  private missingSourceDirs = new Set<string>()
  private networkFailStreak = 0
  /** 本轮连续网络失败尚未触发熔断前暂记的失败项；一旦触发断网暂停则整组回滚并重排续传 */
  private recentNetworkFailures: Array<{
    item: PlanItem
    failure: CopyFailure
  }> = []
  /** 因中途断网暂停而中断、需在点击「继续」后无缝重排回待复制队列的项 */
  private deferredNetworkItems: PlanItem[] = []
  private flightAbort = new AbortController()
  private currentPath = ''
  /** 最近几秒的字节采样，用于实时网速 */
  private readonly speed = new SpeedMeter()
  /** 状态、暂停、中断信号、终态、节流与心跳统一由 lifecycle 维护 */
  private readonly lifecycle: TaskLifecycle = createTaskLifecycle({
    emit: () => this.emit(this.snapshot()),
    tickEveryMs: PROGRESS_TICK_MS,
    onTick: () => this.speed.value(Date.now(), this.copiedBytes),
    cancelMessage: '复制已取消',
  })

  /**
   * 是否已经规划过。
   *
   * 不能再用 plan.length 判断「首次执行」：重试失败项时 plan 是失败子集，
   * 若失败项恰好为 0（全部被跳过），plan 也是空，会被误判成首次执行并
   * 重跑 buildPlan，把「只重试失败项」变成「全量重跑」。
   */
  private planned = false

  constructor(options: CopyRunnerOptions) {
    this.scanTaskId = options.scanTaskId
    this.targetDir = options.targetDir
    this.category = normalizeScanCategory(options.category)
    this.params = options.params
    this.source = options.images
    this.emit = options.emit
    this.fs = {
      ...defaultCopyFs,
      ...options.fs,
      statFile: options.fs?.statFile ?? options.statFile,
      // 测试注入内存 fs 且未显式提供 dirExists 时不做真实磁盘探测
      dirExists: options.fs ? options.fs.dirExists : defaultCopyFs.dirExists,
    }
    this.concurrency = Math.max(
      1,
      Math.floor(options.load?.concurrency ?? DEFAULT_COPY_CONCURRENCY),
    )
    this.limiter = createLimiter(this.concurrency)
    this.batchSize = Math.max(
      1,
      Math.floor(options.load?.batchSize ?? DEFAULT_COPY_BATCH_SIZE),
    )
    this.inactivityTimeoutMs =
      options.inactivityTimeoutMs ?? DEFAULT_COPY_INACTIVITY_TIMEOUT_MS

    this.gate = createAdaptiveGate({
      initial: this.concurrency,
      min: 1,
      onChange: (concurrency, ratio) => {
        this.concurrency = concurrency
        this.limiter.setConcurrency(concurrency)

        console.warn(
          `复制失败率 ${(ratio * 100).toFixed(0)}%，并发降至 ${concurrency}`,
        )
        logger.warn('copy', 'copy.concurrency.downgrade', {
          copyId: this.id,
          ratio,
          concurrency,
        })

        this.touch('', true)
      },
    })
  }

  // ---------------------------------------------------------------- 对外操作

  start(): CopyTask {
    // 首次启动只认 pending；retry() 走 begin()，不受这里限制
    if (this.lifecycle.status !== 'pending') return this.snapshot()
    if (!this.lifecycle.begin()) return this.snapshot()

    this.speed.reset(this.lifecycle.startedAt ?? Date.now(), this.copiedBytes)

    logger.info('copy', 'copy.start', {
      copyId: this.id,
      scanTaskId: this.scanTaskId,
      category: this.category,
      targetDir: this.targetDir,
      layout: this.params.layout,
      conflict: this.params.conflict,
      machines: this.params.machines.length,
      images: this.source.length,
      concurrency: this.concurrency,
      batchSize: this.batchSize,
    })

    this.touch('', true)
    void this.run()

    return this.snapshot()
  }

  pause(reason: PauseReason = 'user'): CopyTask {
    if (!this.lifecycle.pause(reason)) return this.snapshot()

    if (reason === 'network') {
      // 断网自动暂停时立即中断所有在途流式传输，避免界面等待其余慢句柄超时
      this.flightAbort.abort()
    }

    logger.info('copy', 'copy.pause', {
      copyId: this.id,
      reason,
      copied: this.copied,
      failed: this.failures.length,
      skipped: this.skipped,
      alreadyExists: this.alreadyExists,
    })

    this.touch('', true)

    return this.snapshot()
  }

  resume(): CopyTask {
    if (!this.lifecycle.resume()) return this.snapshot()

    this.networkFailStreak = 0
    this.recentNetworkFailures = []
    this.flightAbort = new AbortController()
    // 暂停期间没有字节流动，重新开始计时，别把暂停时长摊进网速
    this.speed.reset(Date.now(), this.copiedBytes)

    logger.info('copy', 'copy.resume', {
      copyId: this.id,
      pausedMs: this.lifecycle.pausedMs(),
    })

    this.touch('', true)

    return this.snapshot()
  }

  cancel(): CopyTask {
    if (!this.lifecycle.cancel()) return this.snapshot()

    this.flightAbort.abort()

    logger.info('copy', 'copy.cancel', {
      copyId: this.id,
      copied: this.copied,
      failed: this.failures.length,
      copiedBytes: this.copiedBytes,
    })

    this.touch('', true)

    return this.snapshot()
  }

  /** 只重试失败的图片；已成功的不会重来 */
  retry(): CopyTask {
    if (!this.isFinal()) return this.snapshot()
    if (!this.failures.length) return this.snapshot()

    logger.info('copy', 'copy.retry', {
      copyId: this.id,
      failures: this.failures.length,
      sample: this.failures.slice(0, 5).map((failure) => ({
        path: failure.path,
        reason: failure.reason,
      })),
    })

    // 从最初的源清单里找回原项，而不是拿 failure.path 反推：
    // path 与 name 是两回事（path 是展示用的相对路径，name 是文件名），
    // 用 path 反推会丢 machine 字段（按机台分组就建错目录）；
    // 而 from 在 Windows 上可能带尾随反斜杠，split 会切出空串。
    const byPath = new Map(this.source.map((item) => [item.absolutePath, item]))

    this.plan = this.failures.map((failure) => {
      const image = byPath.get(failure.from)
      // 失败时已经把分组目录记下来了，直接沿用；不能从绝对路径反推，
      // 否则盘符和目标目录会被当成子目录拼进下一次 createFolders。
      const fallbackImage: ScannedImage = image ?? {
        path: failure.path,
        absolutePath: failure.from,
        // 找不到原项时用真实文件名兜底，不能用 path 的末段
        name: basename(failure.from),
      }
      const folder =
        failure.folder ?? folderOf(fallbackImage, this.params.layout)

      return {
        image: fallbackImage,
        folder,
        from: failure.from,
        to: failure.to,
        renamed:
          basename(failure.to) !== (image?.name ?? basename(failure.from)),
        // 重试是明确要求「再写一次」，所以一律按复制处理，不做跳过判定
        action: 'copy',
      }
    })
    // 计划已经手工构造好，run() 不能再重跑 buildPlan
    this.planned = true
    this.cursor = 0
    this.copied = 0
    this.renamed = 0
    this.skipped = 0
    this.alreadyExists = 0
    this.roundTotal = this.plan.length
    this.copyTotal = this.plan.length
    this.totalBytes = 0
    this.copiedBytes = 0
    this.failedBytes = 0
    this.sizeUnknown = 0
    this.failures = []
    this.deferredNetworkItems = []
    this.networkFailStreak = 0
    this.recentNetworkFailures = []
    this.flightAbort = new AbortController()
    this.error = null
    // 新一轮执行：终态 promise、中断信号与暂停计时都由 lifecycle 重置
    if (!this.lifecycle.begin()) return this.snapshot()
    this.speed.reset(this.lifecycle.startedAt ?? Date.now(), this.copiedBytes)
    this.touch('', true)
    void this.run()

    return this.snapshot()
  }

  snapshot(): CopyTask {
    return {
      id: this.id,
      scanTaskId: this.scanTaskId,
      category: this.category,
      status: this.lifecycle.status,
      pauseReason: this.lifecycle.pauseReason,
      progress: this.progress(),
      error: this.error,
      // 失败明细带上限：几万条全塞进 IPC 会拖垮渲染层。
      // 批量失败通常发生在网络断开，前 200 条足够定位问题。
      failures: this.failures.slice(0, 200),
      manifestPath: this.manifestPath,
    }
  }

  isFinal(): boolean {
    return isFinalCopyStatus(this.lifecycle.status)
  }

  waitSettled(): Promise<void> {
    return this.lifecycle.waitSettled().then(() => undefined)
  }

  // ---------------------------------------------------------------- 执行主体

  private progress(): CopyProgress {
    const total = this.roundTotal
    // 跳过的也是「处理完了」：它已经比对过目标目录并做出了决定，
    // 只是没落盘。分母用 roundTotal（含已存在/源内重名跳过），
    // 分子也包含它们，完成时两边才能对上。
    const done =
      this.copied + this.failures.length + this.skipped + this.alreadyExists
    // 吞吐不算暂停：用户暂停十分钟再继续，不该把速度摊薄成接近 0
    const now = Date.now()
    const activePausedMs = this.lifecycle.pausedMs(now)
    const elapsed = Math.max(
      0,
      (this.lifecycle.finishedAt ?? now) -
        (this.lifecycle.startedAt ?? now) -
        activePausedMs,
    )
    const ratio = total > 0 ? Math.min(1, done / total) : 0
    const batchTotal =
      this.copyTotal > 0 ? Math.ceil(this.copyTotal / this.batchSize) : 0
    const batchDone = this.copied + this.failures.length
    const averageBytesPerSecond =
      elapsed > 0 ? Math.round((this.copiedBytes / elapsed) * 1000) : 0
    // 运行中显示最近 5 秒的实时速度；终态/暂停给出整轮平均，供界面标注「平均网速」
    const bytesPerSecond =
      this.lifecycle.status === 'running'
        ? this.speed.value(Date.now(), this.copiedBytes)
        : averageBytesPerSecond
    // 窗口刚开始时还没有样本，ETA 仍有累计平均可用
    const etaSpeed = bytesPerSecond > 0 ? bytesPerSecond : averageBytesPerSecond

    // 有完整字节信息时优先按字节估剩余；否则回退到按张数
    let etaMs: number | null = null

    if (this.lifecycle.status === 'running' && ratio < 1) {
      const remainingBytes =
        this.totalBytes - this.copiedBytes - this.failedBytes

      if (
        this.sizeUnknown === 0 &&
        remainingBytes > 0 &&
        etaSpeed > 0 &&
        elapsed >= 3000
      ) {
        etaMs = Math.round((remainingBytes / etaSpeed) * 1000)
      } else if (ratio >= 0.03) {
        // 张数回退：3% 以后估算才稳，又比原来的 10% 更早给出预期
        etaMs = Math.round((elapsed / ratio) * (1 - ratio))
      }
    }

    return {
      status: this.lifecycle.status,
      copied: this.copied,
      total,
      copyTotal: this.copyTotal,
      failed: this.failures.length,
      batchIndex:
        batchTotal > 0
          ? Math.min(
              Math.max(1, Math.ceil(batchDone / this.batchSize)),
              batchTotal,
            )
          : 0,
      batchTotal,
      targetDir: this.targetDir,
      layout: this.params.layout,
      renamed: this.renamed,
      skipped: this.skipped,
      alreadyExists: this.alreadyExists,
      conflict: this.params.conflict ?? DEFAULT_PREFERENCES.copyConflict,
      totalBytes: this.totalBytes,
      copiedBytes: this.copiedBytes,
      failedBytes: this.failedBytes,
      bytesPerSecond,
      sizeUnknown: this.sizeUnknown,
      currentPath: this.currentPath,
      startedAt: this.lifecycle.startedAt,
      finishedAt: this.lifecycle.finishedAt,
      pausedMs: activePausedMs,
      elapsedMs: elapsed,
      etaMs,
    }
  }

  private async run(): Promise<void> {
    try {
      // 只有从未规划过才做规划；重试时 plan 已是失败项的子集，
      // 重试后 planned 保持 true，空计划直接结束
      if (!this.planned) {
        this.planned = true
        await this.buildPlan()
      }

      if (!this.plan.length) {
        // 全部被跳过时也得走完收尾：清单是「这次要复制哪些图」的凭据，
        // 跳过一张不写，用户事后无法核对到底点了哪些机台。
        await this.writeManifest()
        this.finish('completed')

        return
      }

      // 历史记录恢复复制时，先按唯一源目录轻量抽检存在性：
      // 若整批源目录均已被远程清理，直接中止并不建空目录；部分缺失则跳过对应目录的无谓 copyFile。
      await this.verifySourceDirs()

      // 先量一遍源文件大小：后面的总大小、吞吐与字节 ETA 都靠它。
      // stat 失败不影响复制，只是该文件按大小未知处理。
      await this.measurePlan()
      await this.writeManifest()
      await this.createFolders()
      await this.copyAll()

      this.finish('completed')
    } catch (error) {
      if (isAbortError(error)) {
        this.finish('canceled')
      } else {
        this.error = (error as Error)?.message ?? '复制过程中发生未知错误'
        logger.error('copy', 'copy.run.failed', {
          copyId: this.id,
          error,
        })
        this.finish('failed')
      }
    }
  }

  private finish(status: 'completed' | 'canceled' | 'failed'): void {
    // 已经被 cancel() 定稿时不会覆盖
    this.lifecycle.finish(status)
    this.currentPath = ''

    const { status: finalStatus, startedAt } = this.lifecycle
    const finishedAt = this.lifecycle.finishedAt ?? Date.now()

    logger.info('copy', 'copy.end', {
      copyId: this.id,
      status: finalStatus,
      copied: this.copied,
      copyTotal: this.copyTotal,
      failed: this.failures.length,
      skipped: this.skipped,
      alreadyExists: this.alreadyExists,
      renamed: this.renamed,
      totalBytes: this.totalBytes,
      copiedBytes: this.copiedBytes,
      failedBytes: this.failedBytes,
      elapsedMs: finishedAt - (startedAt ?? finishedAt),
      error: this.error,
    })

    if (finalStatus === 'failed') {
      logger.error('copy', 'copy.failed', {
        copyId: this.id,
        error: this.error,
      })
    }

    this.touch('', true)
    this.lifecycle.settle()
  }

  /** 本次任务应复制的完整图片集合；清单从这里取 */
  private taskImages(): ScannedImage[] {
    return selectCopyImages(this.source, this.params.machines)
  }

  /** 规划目标路径：按布局建子目录，按重名策略决定改名 / 跳过 / 覆盖 */
  private async buildPlan(): Promise<void> {
    // 与复制面板的预检查共用同一次判定：预览说几张、冲突几个，
    // 执行时就是同样的结果
    const built = await buildCopyPlan({
      images: this.source,
      params: this.params,
      targetDir: this.targetDir,
    })

    this.plan = built.items
    this.roundTotal = built.picked.length
    this.copyTotal = built.copyTotal
    this.alreadyExists = built.alreadyExists

    logger.info('copy', 'copy.plan', {
      copyId: this.id,
      planned: this.roundTotal,
      copyTotal: this.copyTotal,
      alreadyExists: this.alreadyExists,
      skipped: this.plan.filter((item) => item.action === 'skip').length,
      renamed: this.plan.filter((item) => item.renamed).length,
    })
  }

  /**
   * 按唯一源目录做轻量存在性检查：
   * - 全部目录明确 ENOENT：直接中止复制并提示重新扫描（不建空目录、不写清单）；
   * - 部分目录明确 ENOENT：记入 `missingSourceDirs`，后续 copyOne 直接记失败并跳过无谓 SMB 往返。
   */
  private async verifySourceDirs(): Promise<void> {
    this.missingSourceDirs.clear()
    const checkDir = this.fs.dirExists
    if (!checkDir) return

    const work = this.plan.filter((item) => item.action === 'copy')
    if (!work.length) return

    const uniqueDirs = [...new Set(work.map((item) => dirname(item.from)))]
    const missing = new Set<string>()

    await this.pool(uniqueDirs, async (dir) => {
      await this.checkpoint()
      const exists = await checkDir(dir)
      if (exists === false) missing.add(dir)
    })

    if (missing.size === uniqueDirs.length) {
      throw new Error('远程源目录已被清理，请重新扫描后再试')
    }

    this.missingSourceDirs = missing
  }

  /**
   * 量一遍待复制源文件的大小。
   *
   * 只解析真正要写盘的项；自带 `image.size` 或命中旧记录缓存的项直接零 IO 回填（不受 5000 张上限影响），
   * 仅对缺失 `size` 的未知项执行带超时与共享根熔断的受限探测。
   */
  private async measurePlan(): Promise<void> {
    const items = this.plan.filter((item) => item.action === 'copy')

    const measured = await measureImageSizes(
      items.map((item) => item.image),
      {
        statFile: this.fs.statFile,
        onSize: (index, size) => {
          items[index].size = size
        },
      },
    )

    this.totalBytes = measured.totalBytes
    this.sizeUnknown = measured.sizeUnknown

    logger.info('copy', 'copy.measure', {
      copyId: this.id,
      items: items.length,
      totalBytes: this.totalBytes,
      sizeUnknown: this.sizeUnknown,
    })
  }

  private async createFolders(): Promise<void> {
    const folders = new Set(
      this.plan.map((item) => item.folder.join('/')).filter(Boolean),
    )

    for (const folder of folders) {
      const dir = join(this.targetDir, ...folder.split('/'))

      try {
        await this.fs.mkdir(dir)
        logger.debug('copy', 'copy.folder.created', {
          copyId: this.id,
          dir,
        })
      } catch (error) {
        logger.error('copy', 'copy.folder.create.failed', {
          copyId: this.id,
          dir,
          error,
        })
        throw new Error(
          `无法创建目录「${dir}」：${(error as Error)?.message ?? '未知错误'}`,
        )
      }
    }
  }

  /**
   * 清单写在目标目录根下，内容是参与这次复制的相对路径。
   * 分组复制时也放根下 —— 跟着某个机台子目录走会让用户找不到。
   */
  private async writeManifest(): Promise<void> {
    const target = join(this.targetDir, MANIFEST_NAME)
    // 清单永远取任务完整图片集合，不取 this.plan：
    // 重试失败项时 plan 只剩失败子集，不能让它覆盖掉全量清单
    const images = this.taskImages()

    const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`

    try {
      await this.fs.mkdir(this.targetDir)
      await this.fs.writeFile(
        temp,
        images.map((image) => image.path).join('\n'),
      )
      await this.fs.rename(temp, target)
      this.manifestPath = target

      logger.info('copy', 'copy.manifest', {
        copyId: this.id,
        path: target,
        images: images.length,
      })
    } catch (error) {
      // 清单只是辅助信息，写不进去不该让整次复制失败
      await this.fs.rm(temp).catch(() => undefined)
      this.manifestPath = null
      logger.warn('copy', 'copy.manifest.failed', {
        copyId: this.id,
        target,
        error,
      })
    }
  }

  private async copyAll(): Promise<void> {
    // 规划阶段就已经决定跳过的项（目标已存在 / 源内重名）在这里一次性结清：
    // 它们不碰磁盘，没必要占用并发通道。以前它们混在 plan 里交给 copyOne，
    // 而 copyOne 一进来就 return，pool 的 next 游标与批号推进节奏对不上，
    // 极端情况下还会让「全部跳过」变成 0/0 的进度。
    for (const item of this.plan) {
      if (item.action === 'skip') this.skipped += 1
    }

    const work = this.plan.filter((item) => item.action === 'copy')
    const total = work.length
    this.copyTotal = total
    this.networkFailStreak = 0
    this.recentNetworkFailures = []
    this.deferredNetworkItems = []
    this.flightAbort = new AbortController()

    logger.info('copy', 'copy.all.start', {
      copyId: this.id,
      work: total,
      totalBytes: this.totalBytes,
      concurrency: this.concurrency,
      batchSize: this.batchSize,
    })

    this.touch('', true)

    const queue = work.slice(this.cursor)
    let completedInRound = 0

    while (queue.length > 0 || this.deferredNetworkItems.length > 0) {
      await this.checkpoint()

      if (this.deferredNetworkItems.length > 0) {
        queue.unshift(...this.deferredNetworkItems.splice(0))
      }

      const currentBatch = queue.splice(0)
      await this.pool(currentBatch, async (item) => {
        const outcome = await this.copyOne(item)
        if (outcome === 'deferred') return

        completedInRound += 1
        this.cursor += 1

        if (completedInRound % this.batchSize === 0 || this.cursor >= total) {
          logger.debug('copy', 'copy.batch.end', {
            copyId: this.id,
            cursor: this.cursor,
            total,
            copied: this.copied,
            failed: this.failures.length,
            copiedBytes: this.copiedBytes,
          })
          this.touch('', true)
        }
      })
    }
  }

  private async copyOne(item: PlanItem): Promise<'settled' | 'deferred'> {
    await this.checkpoint()

    // 走到这里的只可能是 action === 'copy'；跳过项在 copyAll 里已结清
    this.currentPath = item.to
    const startedAt = Date.now()

    // 源目录抽检已确认被清理：不再发无谓的 copyFile，也不触发并发降档
    if (this.missingSourceDirs.has(dirname(item.from))) {
      this.failedBytes += item.size ?? 0
      this.failures.push({
        path: item.image.path,
        from: item.from,
        to: item.to,
        folder: item.folder,
        reason: MISSING_SOURCE_REASON,
      })
      this.touch(item.to)
      return 'settled'
    }

    let streamedBytes = 0
    const itemSignal = AbortSignal.any([
      this.lifecycle.signal,
      this.flightAbort.signal,
    ])

    try {
      await this.fs.copyFile(item.from, item.to, {
        signal: itemSignal,
        inactivityTimeoutMs: this.inactivityTimeoutMs,
        onProgress: (deltaBytes) => {
          streamedBytes += deltaBytes
          this.copiedBytes += deltaBytes
          this.networkFailStreak = 0
          this.recentNetworkFailures = []
          this.speed.value(Date.now(), this.copiedBytes)
          this.touch(item.to)
        },
      })

      this.copied += 1
      this.networkFailStreak = 0
      this.recentNetworkFailures = []
      // 自定义测试 adapter 不回调 onProgress 时按已知体积补齐；
      // 若流式读取字节与预检 size 存在差异，以已知 item.size 对齐保持 copiedBytes === totalBytes 恒成立
      if (item.size !== undefined) {
        this.copiedBytes += item.size - streamedBytes
      } else if (streamedBytes === 0) {
        this.copiedBytes += 0
      }
      if (item.renamed) this.renamed += 1
      this.gate.sample(false)

      const elapsedMs = Date.now() - startedAt
      // 逐文件全量日志在真机单次会话可膨胀至数 MB（占整份日志 >50%）；
      // 正常进度已由 copy.batch.end 汇总，这里只记录慢文件（>= 500ms）供排障
      if (elapsedMs >= 500) {
        logger.debug('copy', 'copy.file.slow', () => ({
          copyId: this.id,
          from: item.from,
          to: item.to,
          bytes: item.size,
          ms: elapsedMs,
          renamed: item.renamed,
        }))
      }
      return 'settled'
    } catch (error) {
      // 未完成的文件不计入已复制字节，回滚途中累加的流式增量
      if (streamedBytes > 0) {
        this.copiedBytes = Math.max(0, this.copiedBytes - streamedBytes)
      }

      // 整轮任务取消：立即向上抛出终止
      if (this.lifecycle.signal.aborted) throw error

      // 若任务已处于断网暂停态（或被断网 flightAbort 主动打断），把本文件放回待续传队列，不计为永久失败
      if (
        this.flightAbort.signal.aborted ||
        (this.lifecycle.status === 'paused' &&
          this.lifecycle.pauseReason === 'network')
      ) {
        this.deferredNetworkItems.push(item)
        return 'deferred'
      }

      if (isAbortError(error)) throw error

      const missing = isMissingFsError(error)
      const networkFailed =
        !missing && (await isCopyNetworkError(error, item.from))

      if (networkFailed) {
        this.networkFailStreak += 1
        this.gate.sample(true)

        // 再次检查并发伙伴是否已经触发了断网自动暂停
        if (
          this.lifecycle.status === 'paused' &&
          this.lifecycle.pauseReason === 'network'
        ) {
          this.deferredNetworkItems.push(item)
          return 'deferred'
        }

        if (
          this.networkFailStreak >= COPY_NETWORK_PAUSE_STREAK &&
          this.lifecycle.status === 'running'
        ) {
          // 把前几次连带断网的失败项从 failures 回滚到续传队列，点击「继续」后整组无缝补完
          for (const prev of this.recentNetworkFailures.splice(0)) {
            const idx = this.failures.indexOf(prev.failure)
            if (idx >= 0) this.failures.splice(idx, 1)
            this.failedBytes = Math.max(
              0,
              this.failedBytes - (prev.item.size ?? 0),
            )
            this.cursor = Math.max(0, this.cursor - 1)
            this.deferredNetworkItems.push(prev.item)
          }
          this.deferredNetworkItems.push(item)
          logger.warn('copy', 'copy.network.pause', {
            copyId: this.id,
            streak: this.networkFailStreak,
            from: item.from,
            error,
          })
          this.pause('network')
          return 'deferred'
        }
      } else if (!missing) {
        this.networkFailStreak = 0
        this.recentNetworkFailures = []
        this.gate.sample(true)
      }

      const reason = missing
        ? MISSING_SOURCE_REASON
        : ((error as Error)?.message ?? '未知错误')

      this.failedBytes += item.size ?? 0
      const failure: CopyFailure = {
        path: item.image.path,
        from: item.from,
        to: item.to,
        // 重试时靠它还原分组目录，不再从绝对路径反推
        folder: item.folder,
        reason,
      }
      this.failures.push(failure)
      if (networkFailed) {
        this.recentNetworkFailures.push({ item, failure })
      }

      logger.warn('copy', 'copy.file.failed', {
        copyId: this.id,
        from: item.from,
        to: item.to,
        bytes: item.size,
        ms: Date.now() - startedAt,
        reason,
        error,
      })

      return 'settled'
    } finally {
      // 文件刚写完，把字节增量立刻记进窗口，网速不用等下一次心跳
      this.speed.value(Date.now(), this.copiedBytes)
      this.touch(item.to)
    }
  }

  private touch(currentPath: string, force = false): void {
    if (currentPath) this.currentPath = currentPath

    this.lifecycle.touch(force)
  }

  /** 暂停/取消检查点：遍历待办项与每个文件粘贴前都会经过这里 */
  private checkpoint(): Promise<void> {
    return this.lifecycle.checkpoint()
  }

  /**
   * 带并发上限执行，支持中途暂停与批内动态降档。
   *
   * 复用 `utils/limiter`：AdaptiveGate 降档时调用 `setConcurrency` 立即生效，
   * 不必等到下一批；每领一项前先过 `checkpoint()`，暂停时立刻停止派发新项。
   */
  private async pool<T>(
    items: T[],
    worker: (item: T) => Promise<void>,
  ): Promise<void> {
    const running: Promise<void>[] = []

    for (const item of items) {
      await this.checkpoint()
      running.push(this.limiter(() => worker(item)))
    }

    await Promise.all(running)
  }
}
