import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, it } from 'vitest'

import {
  applyPendingCleanupSync,
  computeStorageUsage,
  resolveStorageDirs,
  writePendingCleanupMarker,
} from '../../src/main/services/storage'
import { createTempDirFactory } from '../helpers/tempDir'

const makeTempDir = createTempDirFactory()

const seedDirs = async () => {
  const root = await makeTempDir('qf-storage-')
  const userDataDir = join(root, 'userData')
  const sessionDataDir = join(root, 'chromium')
  const updaterCacheDir = join(root, 'quickfetch-updater')

  await mkdir(join(userDataDir, 'history', 'scan'), { recursive: true })
  await mkdir(join(userDataDir, 'history', 'excel'), { recursive: true })
  await mkdir(join(userDataDir, 'logs'), { recursive: true })
  await mkdir(join(sessionDataDir, 'Cache'), { recursive: true })
  await mkdir(join(sessionDataDir, 'GPUCache'), { recursive: true })
  await mkdir(join(sessionDataDir, 'Local Storage'), { recursive: true })
  await mkdir(updaterCacheDir, { recursive: true })

  // 用户数据（清理缓存时必须保留）
  await writeFile(join(userDataDir, 'settings.json'), '1234567890') // 10B
  await writeFile(join(userDataDir, 'history', 'scan', 'a.json'), '12345') // 5B
  await writeFile(join(userDataDir, 'logs', '2026-12-06.log'), '123456') // 6B
  await writeFile(join(sessionDataDir, 'Local Storage', 'leveldb'), '1234') // 4B

  // 缓存与临时文件（清理缓存时应删除）
  await writeFile(join(sessionDataDir, 'Cache', 'c1'), 'a'.repeat(100)) // 100B
  await writeFile(join(sessionDataDir, 'GPUCache', 'g1'), 'b'.repeat(50)) // 50B
  await writeFile(join(updaterCacheDir, 'setup.exe'), 'c'.repeat(200)) // 200B
  await writeFile(join(userDataDir, 'settings.json.123.tmp'), 'd'.repeat(20)) // 20B

  return { userDataDir, sessionDataDir, updaterCacheDir }
}

describe('存储空间统计与重启无锁清理', () => {
  it('storage: 准确区分缓存体积与全部数据体积', async () => {
    const dirs = await seedDirs()
    const usage = await computeStorageUsage(dirs)

    assert.equal(usage.cacheBytes, 100 + 50 + 200 + 20)
    assert.equal(usage.allDataBytes, 10 + 5 + 6 + 4 + 100 + 50 + 200 + 20)
  })

  it('storage: 清理缓存仅删缓存与临时文件，保留 Local Storage/设置/历史/日志', async () => {
    const dirs = await seedDirs()
    writePendingCleanupMarker(dirs.userDataDir, 'cache')

    const applied = applyPendingCleanupSync(dirs)
    assert.equal(applied, 'cache')

    // 缓存已清空
    assert.equal(existsSync(join(dirs.sessionDataDir, 'Cache')), false)
    assert.equal(existsSync(join(dirs.sessionDataDir, 'GPUCache')), false)
    assert.equal(existsSync(dirs.updaterCacheDir), false)
    assert.equal(
      existsSync(join(dirs.userDataDir, 'settings.json.123.tmp')),
      false,
    )

    // 正常使用所需数据全部保留
    assert.equal(existsSync(join(dirs.userDataDir, 'settings.json')), true)
    assert.equal(
      existsSync(join(dirs.userDataDir, 'history', 'scan', 'a.json')),
      true,
    )
    assert.equal(
      existsSync(join(dirs.userDataDir, 'logs', '2026-12-06.log')),
      true,
    )
    assert.equal(
      existsSync(join(dirs.sessionDataDir, 'Local Storage', 'leveldb')),
      true,
    )

    // 标记文件已消费，再次启动不再执行
    assert.equal(applyPendingCleanupSync(dirs), null)
  })

  it('storage: 清空数据删除全部设置、历史、日志与 sessionData', async () => {
    const dirs = await seedDirs()
    writePendingCleanupMarker(dirs.userDataDir, 'all')

    const applied = applyPendingCleanupSync(dirs)
    assert.equal(applied, 'all')

    assert.equal(existsSync(join(dirs.userDataDir, 'settings.json')), false)
    assert.equal(existsSync(join(dirs.userDataDir, 'history')), false)
    assert.equal(existsSync(join(dirs.userDataDir, 'logs')), false)
    assert.equal(existsSync(dirs.sessionDataDir), false)
    assert.equal(existsSync(dirs.updaterCacheDir), false)
  })

  it('storage: resolveStorageDirs 始终定位到独立 chromium 目录，不依赖 app.setPath 时序', () => {
    const dirs = resolveStorageDirs()
    assert.notEqual(dirs.sessionDataDir, dirs.userDataDir)
    assert.ok(
      dirs.sessionDataDir.endsWith('chromium'),
      `sessionDataDir 应指向 chromium 目录，实际: ${dirs.sessionDataDir}`,
    )
  })
})
