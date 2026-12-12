import { app } from 'electron'
import { execFile } from 'node:child_process'
import { createConnection } from 'node:net'
import { networkInterfaces } from 'node:os'

import type { NetworkCheckResult, ScanCategory } from '../../shared/ipc'
import { EL_NETWORK_NAME, NETWORK_NAME } from '../../shared/networkHint'
import { logger } from '../services/log'

const WIFI_QUERY_TIMEOUT_MS = 2_000
const PROBE_CACHE_TTL_MS = 3_000
const SMB_PORT = 445
const DEFAULT_PROBE_TIMEOUT_MS = 2_000
const PROBE_RETRY_DELAY_MS = 300

/** 从 UNC 路径（\\10.108.164.2\share\...）提取主机名/IP；非 UNC 路径返回 null */
export const extractUncHost = (path: string): string | null => {
  const match = /^\\\\([^\\/]+)(?:[\\/]|$)/.exec(path.trim())
  return match ? match[1] : null
}

/** 快速 TCP 端口探测；失败或超时均返回 false，不抛出异常 */
export const probeTcpHost = (
  host: string,
  port = SMB_PORT,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
): Promise<boolean> => {
  const trimmedHost = host.trim()
  if (!trimmedHost) return Promise.resolve(false)

  const clampedTimeout = Math.min(Math.max(timeoutMs, 300), 5_000)

  return new Promise((resolve) => {
    let settled = false
    const finish = (reachable: boolean) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(reachable)
    }

    const socket = createConnection({ host: trimmedHost, port })
    socket.setTimeout(clampedTimeout)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

interface ProbeCacheEntry {
  expiresAt: number
  promise: Promise<boolean>
}

const probeCache = new Map<string, ProbeCacheEntry>()

/**
 * 带短时 TTL 缓存的 SMB 445 端口探测。
 *
 * 扫描中途断网时，Windows SMB 负缓存会在毫秒内对后续十几台机台连发 UNKNOWN；
 * 同主机 3 秒内共享一次探测结果，避免重复等待又能即时把 UNKNOWN 归因到 network。
 */
export const probeUncHostCached = (
  host: string,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
): Promise<boolean> => {
  const key = host.trim().toLowerCase()
  const now = Date.now()
  const existing = probeCache.get(key)

  if (existing && existing.expiresAt > now) {
    return existing.promise
  }

  const promise = (async () => {
    const first = await probeTcpHost(host, SMB_PORT, timeoutMs)
    if (first) return true

    await new Promise((resolve) => setTimeout(resolve, PROBE_RETRY_DELAY_MS))
    return probeTcpHost(host, SMB_PORT, timeoutMs)
  })()
  probeCache.set(key, { expiresAt: now + PROBE_CACHE_TTL_MS, promise })
  return promise
}

const isLinkLocalAddress = (address: string, family: string): boolean => {
  if (family === 'IPv4') return address.startsWith('169.254.')
  return address.toLowerCase().startsWith('fe80:')
}

/** 是否存在至少一个活跃的非回环、非链路本地网络接口 */
export const hasActiveNetworkInterface = (): boolean => {
  const interfaces = networkInterfaces()

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue
    for (const info of entries) {
      if (info.internal) continue
      if (isLinkLocalAddress(info.address, String(info.family))) continue
      return true
    }
  }

  return false
}

/**
 * 解析 `netsh wlan show interfaces` 输出中的当前已连接 WiFi SSID。
 * 兼容中文 Windows（状态: 已连接）与英文 Windows（State: connected）。
 */
export const parseNetshWifiSsid = (output: string): string | null => {
  const lines = output.split(/\r?\n/)
  let connected = false

  for (const line of lines) {
    // 遇到新网卡段落时重置状态
    if (/^\s*(?:Name|名称)\s*[:：]/i.test(line)) {
      connected = false
      continue
    }

    const stateMatch = /^\s*(?:State|状态)\s*[:：]\s*(.+)$/i.exec(line)
    if (stateMatch) {
      const value = stateMatch[1].trim().toLowerCase()
      connected = value === 'connected' || value === '已连接'
      continue
    }

    if (!connected) continue

    // 只匹配 SSID，避免匹配 BSSID
    const ssidMatch = /^\s*SSID\s*[:：]\s*(.+)$/i.exec(line)
    if (ssidMatch) {
      const ssid = ssidMatch[1].trim()
      if (ssid) return ssid
    }
  }

  return null
}

/**
 * 解码 Windows 控制台子进程原始字节输出。
 * 优先按严格 UTF-8 解码；若包含非法 UTF-8 字节（如简体中文 Windows 默认 CP936/GBK），
 * 自动回退到 `gb18030`（GBK 超集），避免中文关键字乱码。
 */
export const decodeWindowsConsoleOutput = (
  buffer: Uint8Array,
): { text: string; encoding: 'utf-8' | 'gb18030' } => {
  try {
    return {
      text: new TextDecoder('utf-8', { fatal: true }).decode(buffer),
      encoding: 'utf-8',
    }
  } catch {
    return {
      text: new TextDecoder('gb18030', { fatal: false }).decode(buffer),
      encoding: 'gb18030',
    }
  }
}

/** 在 Windows 上读取当前已连接的 WiFi SSID；无无线网卡或未连 WiFi 时返回 null */
const queryWindowsWifiSsid = (): Promise<string | null> =>
  new Promise((resolve) => {
    execFile(
      'netsh',
      ['wlan', 'show', 'interfaces'],
      { timeout: WIFI_QUERY_TIMEOUT_MS, windowsHide: true, encoding: 'buffer' },
      (error, stdout, stderr) => {
        if (error) {
          const decodedErr =
            stderr && stderr.length > 0
              ? decodeWindowsConsoleOutput(stderr)
              : null
          logger.warn('net', 'wifi.netsh.failed', {
            error,
            stderr: decodedErr?.text ?? '',
            stderrEncoding: decodedErr?.encoding,
          })
          resolve(null)
          return
        }
        if (!stdout || stdout.length === 0) {
          logger.debug('net', 'wifi.netsh.empty')
          resolve(null)
          return
        }
        const { text, encoding } = decodeWindowsConsoleOutput(stdout)
        const ssid = parseNetshWifiSsid(text)
        logger.debug('net', 'wifi.netsh.parsed', {
          encoding,
          bytes: stdout.length,
          ssid,
          rawOutput: text,
        })
        resolve(ssid)
      },
    )
  })

/**
 * 解析开发环境模拟变量 `WIFI`：
 * - `offline`：模拟断网
 * - `wired` / `ethernet`：模拟有线办公网（在线且无 WiFi）
 * - 其余非空值（如 `JA-PDA` / `JA-PC`）：模拟连接对应 WiFi
 */
export const resolveMockNetworkEnv = (
  raw?: string,
): { online: boolean; wifiSsid: string | null } | null => {
  const value = raw?.trim()
  if (!value) return null

  const lower = value.toLowerCase()
  if (lower === 'offline') return { online: false, wifiSsid: null }
  if (lower === 'wired' || lower === 'ethernet') {
    return { online: true, wifiSsid: null }
  }
  return { online: true, wifiSsid: value }
}

const isPdaWifi = (ssid: string | null): boolean =>
  ssid !== null && ssid.trim().toUpperCase() === NETWORK_NAME.toUpperCase()

/**
 * 按 ADR-0001 规则评估某品类在当前网络环境下是否允许执行依赖网络的操作。
 */
export const evaluateCategoryNetwork = (
  category: ScanCategory,
  env: { online: boolean; wifiSsid: string | null },
): NetworkCheckResult => {
  const { online, wifiSsid } = env

  if (category === 'el') {
    if (isPdaWifi(wifiSsid)) {
      return {
        ok: false,
        online: true,
        wifiSsid,
        reason: 'wrong-wifi',
        title: '请切换网络',
        message: `当前连接的是 [${NETWORK_NAME}] 网络，请先切换至办公网络（如 [${EL_NETWORK_NAME}] 或有线网络）后再重试。`,
      }
    }

    if (!online) {
      return {
        ok: false,
        online: false,
        wifiSsid,
        reason: 'offline',
        title: '当前未连接网络',
        message: `无法访问 EL 共享盘，请先连接办公网络（如 [${EL_NETWORK_NAME}] 或有线网络）后再重试。`,
      }
    }

    return { ok: true, online: true, wifiSsid }
  }

  if (isPdaWifi(wifiSsid)) {
    return { ok: true, online: true, wifiSsid }
  }

  if (!online && !wifiSsid) {
    return {
      ok: false,
      online: false,
      wifiSsid: null,
      reason: 'offline',
      title: '当前未连接网络',
      message: `访问机台图片需要连接质量专用内网 [${NETWORK_NAME}]，请先连接该网络后再重试。`,
    }
  }

  const currentNet = wifiSsid ? `[${wifiSsid}]` : '[有线]'

  return {
    ok: false,
    online,
    wifiSsid,
    reason: 'wrong-wifi',
    title: '请切换网络',
    message: `当前连接的是 ${currentNet} 网络，请先将网络切换至 [${NETWORK_NAME}] 后再重试。`,
  }
}

/**
 * 检查当前设备是否满足指定品类的网络前置条件（见 ADR-0001）：
 * - 生产环境（`app.isPackaged === true`）：忽略 `WIFI` 环境变量，Windows 走真实检测，非 Windows 放行；
 * - 开发环境（`app.isPackaged === false`）：若设置了 `WIFI` 则按模拟值判定，未设置则直接放行。
 */
export const checkCategoryNetwork = async (
  category: ScanCategory,
): Promise<NetworkCheckResult> => {
  if (!app.isPackaged) {
    const mocked = resolveMockNetworkEnv(process.env.WIFI)
    if (!mocked) {
      const result: NetworkCheckResult = {
        ok: true,
        online: true,
        wifiSsid: null,
      }
      logger.debug('net', 'guard.checked', {
        category,
        mode: 'dev-passthrough',
        ...result,
      })
      return result
    }
    const result = evaluateCategoryNetwork(category, mocked)
    logger.debug('net', 'guard.checked', {
      category,
      mode: 'dev-mock',
      mockWifi: process.env.WIFI,
      ok: result.ok,
      online: result.online,
      wifiSsid: result.wifiSsid,
      reason: result.reason,
    })
    return result
  }

  if (process.platform !== 'win32') {
    const result: NetworkCheckResult = {
      ok: true,
      online: true,
      wifiSsid: null,
    }
    logger.debug('net', 'guard.checked', {
      category,
      mode: 'non-win32',
      ...result,
    })
    return result
  }

  const online = hasActiveNetworkInterface()
  const wifiSsid = await queryWindowsWifiSsid()
  const result = evaluateCategoryNetwork(category, { online, wifiSsid })
  logger.info('net', 'guard.checked', {
    category,
    mode: 'win32',
    ok: result.ok,
    online: result.online,
    wifiSsid: result.wifiSsid,
    reason: result.reason,
  })
  return result
}
