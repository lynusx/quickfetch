import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'vitest'

/**
 * 为当前测试文件提供带自动清理的临时目录工厂。
 * 所有通过它创建的目录都会在 afterAll 中统一删除，避免泄漏到系统 tmpdir。
 */
export const createTempDirFactory = () => {
  const dirs: string[] = []

  afterAll(async () => {
    await Promise.all(
      dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
    )
  })

  return async (prefix: string): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), prefix))
    dirs.push(dir)
    return dir
  }
}
