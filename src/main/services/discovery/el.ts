import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

import type { MachineInfo } from '../../../shared/ipc'
import { elPlantOf } from '../../../shared/ipc'
import { toFsPath } from '../../utils/pathx'
import { describeAccessError } from '../scanner/diagnosis'

/**
 * EL 机台发现：读取入口目录下的子目录，校验至少存在一个 `<机台>/EL` 结构后，
 * 按机台名首字母推导东西厂区并自然排序。
 *
 * 与 `shortcuts.ts` / `categories.ts` 一起收进 `discovery/`，
 * 让四类机台的发现逻辑落在同一个目录，不再拆散在 `settings.ts` 中。
 */

const EL_ENTRY_DIR = 'EL'
const PROBE_BATCH_SIZE = 8
const ENTRY_READ_TIMEOUT_MS = 5_000

const readdirWithTimeout = async (
  fsPath: string,
  timeoutMs = ENTRY_READ_TIMEOUT_MS,
) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      readdir(fsPath, { withFileTypes: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error('读取入口目录超时') as NodeJS.ErrnoException
          err.code = 'ETIMEDOUT'
          reject(err)
        }, timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

const compareMachine = (a: string, b: string): number =>
  a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' })

const isElMachineDir = async (
  rootPath: string,
  machineName: string,
): Promise<boolean> => {
  try {
    const info = await stat(toFsPath(join(rootPath, machineName, EL_ENTRY_DIR)))
    return info.isDirectory()
  } catch {
    return false
  }
}

const hasAnyElSubdir = async (
  rootPath: string,
  machines: readonly MachineInfo[],
): Promise<boolean> => {
  for (let i = 0; i < machines.length; i += PROBE_BATCH_SIZE) {
    const batch = machines.slice(i, i + PROBE_BATCH_SIZE)
    const results = await Promise.all(
      batch.map((machine) => isElMachineDir(rootPath, machine.name)),
    )
    if (results.some(Boolean)) return true
  }
  return false
}

export const discoverMachines = async (
  rootPath: string,
): Promise<MachineInfo[]> => {
  let entries
  try {
    entries = await readdirWithTimeout(toFsPath(rootPath))
  } catch (error) {
    throw new Error(
      describeAccessError(error, rootPath, {
        permissionSuffix: '共享目录访问权限',
        category: 'el',
      }),
    )
  }

  const machines: MachineInfo[] = []

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue

    const plant = elPlantOf(entry.name)
    if (!plant) continue

    machines.push({ name: entry.name, plant })
  }

  machines.sort((a, b) => compareMachine(a.name, b.name))

  if (machines.length === 0 || !(await hasAnyElSubdir(rootPath, machines))) {
    throw new Error(
      `「${rootPath}」下未找到符合「<机台>/EL」结构的目录，请确认选的是 EL 入口目录`,
    )
  }

  return machines
}
