import { logger } from '../log'

/**
 * 连续网络不可达机台数的阶梯暂停阈值：4 → 8 → 12（封顶 12）。
 *
 * - 初始连续 4 台机台为 `network` 不可达时自动暂停，提示检查车间网络（JA-PDA / 办公网）；
 * - 用户确认并手动点「继续」后，阈值按 4 → 8 → 12 递进放宽，避免半数离线机台反复打断；
 * - 中途任意一台机台确认网络层连通（可访问、未认证、无权限、目录或共享子目录不存在），
 *   当前连续不可达计数立即清零（已放宽的阶梯阈值保持不回退）。
 */
export const UNREACHABLE_STREAK_LADDER = [4, 8, 12] as const

export interface BreakerStats {
  batchReachable: number
  batchFailed: number
  unreachableMachineStreak: number
  threshold: number
}

export interface BreakerResetOptions {
  /** 是否是在断网自动暂停后由用户手动继续；true 时推进到下一档阶梯阈值 */
  afterNetworkPause?: boolean
}

export interface Breaker {
  /** 按读取次数采样：检测到任何网络层连通响应时立即清零当前连续不可达计数 */
  sampleRead(unreachable: boolean): void
  /**
   * 按机台采样：这一台最终是否网络层连通。
   * - `reachable === true`（可访问、未认证、无权限、目录不存在）：立即清零连续不可达计数；
   * - `reachable === false`（`network` 不可达）：累加连续计数，达到当前阶梯阈值即触发暂停。
   */
  sampleMachine(reachable: boolean): void
  /** 一批开始，清空批内统计快照（跨批的连续不可达计数保留） */
  beginBatch(): void
  /** 一批结束，结清批内统计 */
  endBatch(): void
  /** 用户点「继续」：清空当前连续计数；断网暂停后手动继续时推进到下一档阶梯阈值（4→8→12） */
  reset(options?: BreakerResetOptions): void
  stats(): BreakerStats
}

export interface BreakerOptions {
  taskId: string
  /** 只有运行中才允许自动暂停；已暂停/取消的任务不再触发 */
  isRunning: () => boolean
  onPause: () => void
}

/**
 * 扫描断网熔断器：统一按机台级连续 `network` 不可达计数触发 `4 → 8 → 12` 阶梯暂停。
 */
export const createBreaker = ({
  taskId,
  isRunning,
  onPause,
}: BreakerOptions): Breaker => {
  let batchReachable = 0
  let batchFailed = 0
  let streak = 0
  let ladderIndex = 0

  const currentThreshold = (): number =>
    UNREACHABLE_STREAK_LADDER[
      Math.min(ladderIndex, UNREACHABLE_STREAK_LADDER.length - 1)
    ]

  const resetBatch = (): void => {
    batchReachable = 0
    batchFailed = 0
  }

  return {
    sampleRead(unreachable) {
      // 同批另一台并行机台只要已读通共享根或返回非网络响应，说明客户端网络在线，立即清零连续计数
      if (!unreachable) {
        streak = 0
      }
    },

    sampleMachine(reachable) {
      if (reachable) {
        batchReachable += 1
        streak = 0
        return
      }

      batchFailed += 1
      streak += 1

      const threshold = currentThreshold()
      if (streak >= threshold && isRunning()) {
        logger.warn('scan', 'scan.network.streak', {
          taskId,
          unreachableMachines: streak,
          threshold,
        })

        onPause()
      }
    },

    beginBatch() {
      resetBatch()
    },

    endBatch() {
      // 批内统计保留到 endBatch 之后供日志读取，下一批 beginBatch 时再清零
    },

    reset(options) {
      resetBatch()
      streak = 0
      if (options?.afterNetworkPause) {
        ladderIndex = Math.min(
          ladderIndex + 1,
          UNREACHABLE_STREAK_LADDER.length - 1,
        )
      } else {
        ladderIndex = 0
      }
    },

    stats: () => ({
      batchReachable,
      batchFailed,
      unreachableMachineStreak: streak,
      threshold: currentThreshold(),
    }),
  }
}
