import assert from 'node:assert/strict'
import { writeFile, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  createLogger,
  formatLogLine,
  isLogDayExpired,
  logFileName,
  parseLogDay,
  pruneOldLogs,
  retentionCutoffDay,
  serializeLogValue,
} from '../../src/main/services/log'
import {
  loadFrom,
  normalizePreferences,
} from '../../src/main/services/settings'
import { summarizeIpcArgs } from '../../src/main/ipc/log-summary'
import { describe, it } from 'vitest'
import { createTempDirFactory } from '../helpers/tempDir'

const makeTempDir = createTempDirFactory()

describe('日志格式与序列化', () => {
  it('log: 文件名、日期解析与 7 天保留', async () => {
    assert.equal(logFileName('2026-11-04'), 'quickfetch-2026-11-04.log')
    assert.equal(parseLogDay('quickfetch-2026-11-04.log'), '2026-11-04')
    assert.equal(parseLogDay('other.log'), null)
    assert.equal(parseLogDay('quickfetch-2026-02-31.log'), null)
    assert.equal(retentionCutoffDay('2026-11-04', 7), '2026-10-29')
    assert.equal(retentionCutoffDay('2026-01-02', 7), '2025-12-27')
    assert.equal(retentionCutoffDay('2024-03-01', 7), '2024-02-24')
    assert.equal(isLogDayExpired('2026-10-29', '2026-11-04', 7), false)
    assert.equal(isLogDayExpired('2026-10-28', '2026-11-04', 7), true)
  })

  it('log: 单行格式固定且 meta 换行不拆行', async () => {
    const at = new Date(2026, 10, 4, 10, 23, 45, 123)
    const line = formatLogLine(
      'info',
      'scan',
      'scan.start',
      { taskId: 't1' },
      at,
    )

    assert.equal(
      line,
      '2026-11-04 10:23:45.123 | INFO  | scan | scan.start | {"taskId":"t1"}',
    )

    const multiline = formatLogLine(
      'info',
      'test',
      'line',
      { text: 'a\nb' },
      at,
    )
    assert.equal(multiline.split('\n').length, 1)
  })

  it('log: 序列化 Error/循环引用/字节/长字符串/大数组', async () => {
    const error = Object.assign(new Error('boom'), {
      code: 'ETIMEDOUT',
      errno: -110,
      syscall: 'scandir',
      path: '\\\\10.1.1.2\\SaveImages',
    })
    const serializedError = serializeLogValue(error) as Record<string, unknown>
    assert.equal(serializedError.name, 'Error')
    assert.equal(serializedError.message, 'boom')
    assert.equal(serializedError.code, 'ETIMEDOUT')
    assert.equal(serializedError.errno, -110)
    assert.equal(serializedError.syscall, 'scandir')
    assert.equal(serializedError.path, '\\\\10.1.1.2\\SaveImages')
    assert.match(String(serializedError.stack), /boom/)

    const circular: Record<string, unknown> = {}
    circular.self = circular
    const serializedCircular = serializeLogValue(circular) as Record<
      string,
      unknown
    >
    assert.equal(serializedCircular.self, '[Circular]')

    const bytes = serializeLogValue(new Uint8Array(1024)) as Record<
      string,
      unknown
    >
    assert.equal(bytes.type, 'Uint8Array')
    assert.equal(bytes.byteLength, 1024)

    const long = serializeLogValue('x'.repeat(1500))
    assert.match(String(long), /\+500 chars/)

    const many = serializeLogValue(
      Array.from({ length: 100 }, (_, index) => index),
    ) as unknown[]
    assert.equal(many.length, 21)
    assert.equal(many[20], '[+80 more]')
  })
})

describe('日志运行时与清理', () => {
  it('log: 关闭不写、开启写入、跨天分文件、close 幂等', async () => {
    const dir = await makeTempDir('qf-log-')
    let now = new Date(2026, 10, 4, 10, 0, 0)
    const instance = createLogger({
      dir,
      now: () => now,
      flushIntervalMs: 10,
    })

    instance.info('test', 'disabled', {})
    await instance.flush()

    const before = await readdir(dir).catch(() => [] as string[])
    assert.equal(before.length, 0)

    instance.setEnabled(true)
    instance.info('test', 'one', { a: 1 })

    now = new Date(2026, 10, 5, 10, 0, 0)
    instance.info('test', 'two', { b: 2 })
    await instance.flush()

    const day1 = await readFile(join(dir, logFileName('2026-11-04')), 'utf8')
    const day2 = await readFile(join(dir, logFileName('2026-11-05')), 'utf8')

    assert.match(day1, /log\.enabled/)
    assert.match(day1, /test \| one/)
    assert.doesNotMatch(day1, /test \| two/)
    assert.match(day2, /test \| two/)

    await instance.close(200)
    await instance.close(200)

    const closedLength = day2.length
    instance.info('test', 'after-close', {})
    await instance.flush()

    const day2After = await readFile(
      join(dir, logFileName('2026-11-05')),
      'utf8',
    )
    assert.match(day2After, /log\.session\.end/)
    assert.ok(day2After.length >= closedLength)
    assert.doesNotMatch(day2After, /after-close/)
  })

  it('log: 清理只删过期且匹配命名的文件', async () => {
    const dir = await makeTempDir('qf-prune-')
    const old1 = logFileName('2026-10-27')
    const old2 = logFileName('2026-10-28')
    const keep = logFileName('2026-10-29')
    const today = logFileName('2026-11-04')

    for (const name of [old1, old2, keep, today]) {
      await writeFile(join(dir, name), 'x')
    }
    await writeFile(join(dir, 'notes.txt'), 'keep me')

    const removed = await pruneOldLogs(dir, '2026-11-04', 7)
    assert.deepEqual(removed, [old1, old2])

    const left = (await readdir(dir)).sort()
    assert.deepEqual(left, [keep, today, 'notes.txt'].sort())
  })
})

describe('日志 IPC 摘要与设置归一化', () => {
  it('log: IPC 参数摘要不输出大字节/大数组', async () => {
    const excel = summarizeIpcArgs('saveExcel', [
      { defaultName: 'a.xlsx', data: new Uint8Array(1024 * 1024) },
    ])
    assert.equal(excel.dataBytes, 1024 * 1024)
    assert.ok(JSON.stringify(excel).length < 500)

    const scan = summarizeIpcArgs('createScanTask', [
      {
        category: 'el',
        date: '20261104',
        shift: '白班',
        machines: ['A', 'B', 'C', 'D', 'E', 'F'],
        slots: ['8.5'],
        types: ['NG_脏污'],
      },
    ])
    const machines = scan.machines as { count: number; sample: unknown[] }
    assert.equal(machines.count, 6)
    assert.equal(machines.sample.length, 5)

    const copy = summarizeIpcArgs('startCopyTask', [
      't1',
      'C:/out',
      { layout: 'flat', conflict: 'rename', machines: ['A'] },
    ])
    assert.equal(copy.taskId, 't1')
    assert.equal(copy.targetDir, 'C:/out')
    assert.equal(copy.layout, 'flat')

    const circular: Record<string, unknown> = {}
    circular.self = circular
    assert.doesNotThrow(() => summarizeIpcArgs('setTypeCatalog', [circular]))
  })

  it('settings: debugLogEnabled 只认严格布尔值', async () => {
    assert.equal(normalizePreferences(undefined).debugLogEnabled, false)
    assert.equal(normalizePreferences({}).debugLogEnabled, false)
    assert.equal(
      normalizePreferences({ debugLogEnabled: true }).debugLogEnabled,
      true,
    )
    assert.equal(
      normalizePreferences({ debugLogEnabled: 'true' as never })
        .debugLogEnabled,
      false,
    )
  })

  it('settings: performanceProfile 归一化与 copyBatchSize 5-20 步长 1 截断', async () => {
    const defaults = normalizePreferences(undefined)
    assert.equal(defaults.performanceProfile, 'standard')
    assert.equal(defaults.copyBatchSize, 5)

    assert.equal(
      normalizePreferences({ performanceProfile: 'low' }).performanceProfile,
      'low',
    )
    assert.equal(
      normalizePreferences({ performanceProfile: 'high' }).performanceProfile,
      'high',
    )
    assert.equal(
      normalizePreferences({ performanceProfile: 'turbo' as never })
        .performanceProfile,
      'standard',
    )

    assert.equal(normalizePreferences({ copyBatchSize: 1 }).copyBatchSize, 5)
    assert.equal(normalizePreferences({ copyBatchSize: 8 }).copyBatchSize, 8)
    assert.equal(normalizePreferences({ copyBatchSize: 8.6 }).copyBatchSize, 9)
    assert.equal(normalizePreferences({ copyBatchSize: 15 }).copyBatchSize, 15)
    assert.equal(normalizePreferences({ copyBatchSize: 50 }).copyBatchSize, 20)
  })

  it('settings: loadFrom 按三档展开并支持环境变量覆盖', async () => {
    const envKeys = [
      'QUICKFETCH_READ_CONCURRENCY',
      'QUICKFETCH_MACHINE_BATCH',
      'QUICKFETCH_COPY_CONCURRENCY',
      'QUICKFETCH_COPY_BATCH',
    ] as const
    const saved = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]))

    try {
      for (const k of envKeys) delete process.env[k]

      assert.deepEqual(
        loadFrom(
          normalizePreferences({
            performanceProfile: 'low',
            copyBatchSize: 5,
          }),
        ),
        {
          readConcurrency: 2,
          machineBatchSize: 1,
          copyConcurrency: 3,
          copyBatchSize: 5,
        },
      )
      assert.deepEqual(
        loadFrom(
          normalizePreferences({
            performanceProfile: 'standard',
            copyBatchSize: 10,
          }),
        ),
        {
          readConcurrency: 4,
          machineBatchSize: 2,
          copyConcurrency: 6,
          copyBatchSize: 10,
        },
      )
      assert.deepEqual(
        loadFrom(
          normalizePreferences({
            performanceProfile: 'high',
            copyBatchSize: 20,
          }),
        ),
        {
          readConcurrency: 6,
          machineBatchSize: 3,
          copyConcurrency: 10,
          copyBatchSize: 20,
        },
      )

      process.env.QUICKFETCH_READ_CONCURRENCY = '1'
      process.env.QUICKFETCH_COPY_BATCH = '12'
      assert.deepEqual(
        loadFrom(
          normalizePreferences({
            performanceProfile: 'high',
            copyBatchSize: 5,
          }),
        ),
        {
          readConcurrency: 1,
          machineBatchSize: 3,
          copyConcurrency: 10,
          copyBatchSize: 12,
        },
      )
    } finally {
      for (const k of envKeys) {
        if (saved[k] === undefined) delete process.env[k]
        else process.env[k] = saved[k]
      }
    }
  })
})
