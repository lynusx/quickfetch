import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { toFsPath } from './pathx'

/**
 * 统一的临时文件原子写与残留清理 module。
 *
 * 以前 settings、history、copy manifest、excel export 四处各自手写
 * temp + rename，临时后缀规则和失败清理各不一致。集中到这里后，
 * 所有写盘共享同一份不变量：唯一临时后缀、Windows 长路径兼容、
 * 失败自动回收临时文件，以及按前缀/时效清理残留 `.tmp`。
 */

export interface AtomicWriteOptions {
  /** 写入前是否自动创建父目录，默认 false */
  ensureDir?: boolean
}

export const writeFileAtomic = async (
  target: string,
  data: string | Uint8Array,
  options: AtomicWriteOptions = {},
): Promise<void> => {
  if (options.ensureDir) {
    await mkdir(toFsPath(dirname(target)), { recursive: true })
  }

  const temp = `${target}.${process.pid}.${randomUUID()}.tmp`

  try {
    if (typeof data === 'string') {
      await writeFile(toFsPath(temp), data, 'utf-8')
    } else {
      await writeFile(toFsPath(temp), data)
    }

    await rename(toFsPath(temp), toFsPath(target))
  } catch (error) {
    await rm(toFsPath(temp), { force: true }).catch(() => undefined)
    throw error
  }
}

export interface CleanupTempOptions {
  /** 只清理该前缀开头的 `.tmp` 文件 */
  prefix?: string
  /** 只清理超过该毫秒数的旧 `.tmp` 文件，避免删掉正在写入中的文件 */
  minAgeMs?: number
}

export const cleanupTempFiles = async (
  dir: string,
  options: CleanupTempOptions = {},
): Promise<void> => {
  let names: string[]

  try {
    names = await readdir(toFsPath(dir))
  } catch {
    return
  }

  const { prefix, minAgeMs } = options
  const cutoff = minAgeMs !== undefined ? Date.now() - minAgeMs : null

  await Promise.all(
    names
      .filter((name) => {
        if (!name.endsWith('.tmp')) return false
        if (prefix && !name.startsWith(prefix)) return false
        return true
      })
      .map(async (name) => {
        const full = join(dir, name)

        try {
          if (cutoff !== null) {
            const info = await stat(toFsPath(full))
            if (info.mtimeMs >= cutoff) return
          }

          await rm(toFsPath(full), { force: true })
        } catch {
          // 已被别的进程或清理流程删除
        }
      }),
  )
}
