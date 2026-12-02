import { readdir } from 'node:fs/promises'
import { basename } from 'node:path'

import type { MachineInfo } from '../../../shared/ipc'
import { elPlantOf } from '../../../shared/ipc'
import { toFsPath } from '../../utils/pathx'
import { describeAccessError } from '../scanner/diagnosis'

/**
 * EL 机台发现：读取 DC 根目录下的子目录，按机台名首字母推导东西厂区并自然排序。
 *
 * 与 `shortcuts.ts` / `categories.ts` 一起收进 `discovery/`，
 * 让四类机台的发现逻辑落在同一个目录，不再拆散在 `settings.ts` 中。
 */

const compareMachine = (a: string, b: string): number =>
  a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' })

export const discoverMachines = async (
  rootPath: string,
): Promise<MachineInfo[]> => {
  const dirName = basename(rootPath)

  if (dirName !== 'DC') {
    throw new Error(
      `所选目录不是 DC 根目录（当前为「${dirName}」），请选择名为 DC 的目录`,
    )
  }

  let entries
  try {
    entries = await readdir(toFsPath(rootPath), { withFileTypes: true })
  } catch (error) {
    throw new Error(
      describeAccessError(error, rootPath, {
        permissionSuffix: '共享目录访问权限',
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

  return machines
}
