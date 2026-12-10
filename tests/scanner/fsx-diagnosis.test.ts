import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readDirSafe } from '../../src/main/services/scanner/fsx'
import {
  classifyFailureStatuses,
  classifyReadStatus,
  describeAccessError,
  describeLeafFailure,
  describePrefixFailure,
} from '../../src/main/services/scanner/diagnosis'
import type { DirReadResult } from '../../src/main/services/scanner/fsx'
import { beforeAll, describe, it } from 'vitest'
import { createTempDirFactory } from '../helpers/tempDir'

const makeTempDir = createTempDirFactory()

describe('fsx 错误分类', () => {
  let root = ''

  beforeAll(async () => {
    root = await makeTempDir('qf-fsx-')
  })

  it('fsx: 不存在的目录 → missing', async () => {
    const r = await readDirSafe(join(root, 'nope'))
    assert.equal(r.status, 'missing')
    assert.equal(r.raw?.code, 'ENOENT')
    assert.ok((r.raw?.stack ?? '').length > 0, '应保留原始堆栈')
  })

  it('fsx: 把文件当目录读 → missing（ENOTDIR 属路径错误）', async () => {
    const file = join(root, 'a.txt')
    await writeFile(file, 'x')
    const r = await readDirSafe(join(file, 'sub'))
    assert.equal(r.status, 'missing')
  })

  it('fsx: 权限不足 → denied（Windows/root 下权限位失效，跳过）', async () => {
    // Windows 的 chmod 不改变 ACL，root 不受权限位限制；这组在对应平台跳过
    if (process.platform === 'win32' || process.getuid?.() === 0) {
      console.log('    · 当前平台不执行权限位测试，跳过')
      return
    }

    const locked = join(root, 'locked')
    await mkdir(locked, { recursive: true })
    const { chmod } = await import('node:fs/promises')
    await chmod(locked, 0o000)
    const r = await readDirSafe(join(locked, 'sub'))
    await chmod(locked, 0o755)
    assert.equal(r.status, 'denied')
  })
})

describe('目录失败诊断', () => {
  const readResult = (
    status: DirReadResult['status'],
    extra: Partial<DirReadResult> = {},
  ): DirReadResult => ({
    status,
    dirs: [],
    files: [],
    elapsedMs: 0,
    ...extra,
  })

  it('诊断: 读取状态 → 不可达原因是唯一映射', async () => {
    assert.deepEqual(classifyReadStatus('unreachable'), {
      reason: 'network',
      networkSample: true,
    })
    assert.deepEqual(classifyReadStatus('unreadable'), {
      reason: 'auth',
      networkSample: false,
    })
    assert.deepEqual(classifyReadStatus('denied'), {
      reason: 'denied',
      networkSample: false,
    })
    assert.deepEqual(classifyReadStatus('missing'), { networkSample: false })

    // 越靠近主机的失败优先
    assert.equal(
      classifyFailureStatuses(['missing', 'denied']).reason,
      'denied',
    )
    assert.equal(
      classifyFailureStatuses(['denied', 'unreadable']).reason,
      'auth',
    )
    assert.equal(
      classifyFailureStatuses(['unreadable', 'unreachable']).reason,
      'network',
    )
  })

  it('诊断: 前缀失败只在一处翻译（EL/LXT/PL 共用）', async () => {
    // 成功读取：没有失败项，交给 resolver 自己拼「目录/共享名缺失」
    assert.equal(
      describePrefixFailure({
        statuses: ['ok'],
        layer: 'EL',
        network: { subject: 'A01-A' },
        auth: { subject: '\\\\host\\share' },
        denied: { subject: 'A01-A/EL' },
      }),
      null,
    )

    const network = describePrefixFailure({
      statuses: ['missing', 'unreachable'],
      layer: '共享名',
      network: { subject: '\\\\host', code: 'ETIMEDOUT' },
      auth: { subject: '\\\\host', style: 'share-unreadable' },
      denied: { subject: '\\\\host', between: ' 共享' },
    })
    assert.equal(network?.ok, false)
    assert.equal(network?.unreachable, 'network')
    assert.equal(network?.brokenAt, '共享名')
    assert.match(network?.reason ?? '', /不可达（ETIMEDOUT）/)

    // 共享根读不通用 share-unreadable 的说法，与 EL 的目录读取失败区分
    const auth = describePrefixFailure({
      statuses: ['unreadable'],
      layer: '机台标识',
      network: { subject: '\\\\host' },
      auth: { subject: '\\\\host', style: 'share-unreadable' },
      denied: { subject: '\\\\host' },
    })
    assert.equal(auth?.unreachable, 'auth')
    assert.equal(auth?.brokenAt, '机台标识')
    assert.match(auth?.reason ?? '', /共享读不通/)

    const denied = describePrefixFailure({
      statuses: ['denied'],
      layer: '共享名',
      network: { subject: '\\\\host' },
      auth: { subject: '\\\\host', style: 'share-unreadable' },
      denied: { subject: '\\\\host', between: ' 共享' },
    })
    assert.equal(denied?.unreachable, 'denied')
    assert.match(denied?.reason ?? '', /共享的权限/)
  })

  it('诊断: 逐目录失败文案与断网样本', async () => {
    const network = describeLeafFailure({
      result: readResult('unreachable', { code: 'ETIMEDOUT' }),
      where: '\\\\host\\share',
      brokenAt: '日期',
    })
    assert.equal(network.status, 'unreachable')
    assert.equal(network.reason, 'network')
    assert.equal(network.networkSample, true)
    assert.match(network.message, /不可达（ETIMEDOUT）/)
    assert.match(network.message, /JA-PDA/)

    const auth = describeLeafFailure({
      result: readResult('unreadable'),
      where: '\\\\host\\share',
      brokenAt: '日期',
    })
    assert.equal(auth.reason, 'auth')
    assert.equal(auth.networkSample, false)
    assert.match(auth.message, /未认证/)
    assert.match(auth.message, /然后重新扫描/)

    const denied = describeLeafFailure({
      result: readResult('denied'),
      where: '\\\\host\\share',
      brokenAt: '类型',
    })
    assert.equal(denied.reason, 'denied')
    assert.match(denied.message, /该共享的读权限/)

    const missing = describeLeafFailure({
      result: readResult('missing'),
      where: '\\\\host\\share',
      brokenAt: '类型',
      detail: { expected: '8', actual: ['9', '10'] },
    })
    assert.equal(missing.status, 'missing')
    assert.equal(missing.missingName, '8')
    assert.match(missing.message, /实际存在：9、10/)

    const elMissing = describeLeafFailure({
      result: readResult('missing'),
      where: 'A01-A',
      brokenAt: 'EL',
    })
    assert.equal(elMissing.missingName, 'EL')
  })

  it('诊断: 入口读取错误文案统一', async () => {
    const enoent = Object.assign(new Error('missing'), { code: 'ENOENT' })
    const eacces = Object.assign(new Error('denied'), { code: 'EACCES' })

    assert.equal(
      describeAccessError(enoent, 'D:\\entry', { noun: '入口目录' }),
      '入口目录不存在或已被移动：D:\\entry，请重新选择',
    )
    assert.match(
      describeAccessError(eacces, 'D:\\entry', {
        permissionSuffix: '共享目录访问权限',
      }),
      /请检查共享目录访问权限/,
    )
  })
})
