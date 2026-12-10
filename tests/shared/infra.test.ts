import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createTaskTable } from '../../src/main/utils/taskTable'
import { createTaskLifecycle } from '../../src/main/utils/taskLifecycle'
import { IPC_EVENTS, IPC_INVOKE, IPC_SEND } from '../../src/shared/ipc'
import { describe, it } from 'vitest'

describe('任务表淘汰', () => {
  it('任务表: 只淘汰最早的已结束任务', async () => {
    type FakeTask = { id: string; createdAt: number; final: boolean }
    const evicted: string[] = []
    const table = createTaskTable<FakeTask>({
      max: 2,
      isFinal: (task) => task.final,
      onEvict: (task) => evicted.push(task.id),
    })

    table.add({ id: 'old', createdAt: 1, final: true })
    table.add({ id: 'running', createdAt: 2, final: false })
    table.add({ id: 'new', createdAt: 3, final: true })

    assert.deepEqual(evicted, ['old'])
    assert.equal(table.size(), 2)
    assert.equal(table.get('old'), null)
    assert.equal(table.get('running')?.id, 'running')
    assert.deepEqual(
      table.values().map((task) => task.id),
      ['running', 'new'],
    )
  })
})

describe('任务生命周期', () => {
  it('生命周期: 暂停阻塞检查点，恢复后继续', async () => {
    const lifecycle = createTaskLifecycle({ emit: () => {} })

    assert.equal(lifecycle.status, 'pending')
    assert.equal(lifecycle.begin(), true)
    assert.equal(lifecycle.status, 'running')
    assert.notEqual(lifecycle.startedAt, null)

    assert.equal(lifecycle.pause('network'), true)
    assert.equal(lifecycle.status, 'paused')
    assert.equal(lifecycle.pauseReason, 'network')

    let resumed = false
    const waiting = lifecycle.checkpoint().then(() => {
      resumed = true
    })

    await Promise.resolve()
    assert.equal(resumed, false)

    assert.equal(lifecycle.resume(), true)
    await waiting
    assert.equal(resumed, true)
    assert.equal(lifecycle.pauseReason, null)
  })

  it('生命周期: 暂停中取消让检查点抛 AbortError', async () => {
    const lifecycle = createTaskLifecycle({
      emit: () => {},
      cancelMessage: '复制已取消',
    })

    lifecycle.begin()
    lifecycle.pause()

    const waiting = lifecycle.checkpoint()

    assert.equal(lifecycle.cancel(), true)
    assert.equal(lifecycle.status, 'canceled')
    assert.ok(lifecycle.signal.aborted)

    await assert.rejects(waiting, (error: Error) => {
      assert.equal(error.name, 'AbortError')
      assert.equal(error.message, '复制已取消')
      return true
    })

    assert.equal(lifecycle.pause(), false)
    assert.equal(lifecycle.finish('completed'), false)
  })

  it('生命周期: 每轮重建终态 promise 与中断信号', async () => {
    const lifecycle = createTaskLifecycle({ emit: () => {} })

    lifecycle.begin()
    const first = lifecycle.waitSettled()
    lifecycle.finish('completed')
    lifecycle.settle()
    assert.equal(await first, true)

    // 终态后可以再开一轮（复制 retry）
    assert.equal(lifecycle.begin(), true)
    assert.equal(lifecycle.signal.aborted, false)

    let secondDone = false
    const second = lifecycle.waitSettled().then(() => {
      secondDone = true
    })

    await Promise.resolve()
    assert.equal(secondDone, false)

    lifecycle.finish('failed')
    lifecycle.settle()
    await second
    assert.equal(secondDone, true)
  })

  it('生命周期: 进度节流与强制推送', async () => {
    let emits = 0
    const lifecycle = createTaskLifecycle({
      emit: () => {
        emits += 1
      },
      throttleMs: 60_000,
    })

    lifecycle.begin()
    lifecycle.touch()
    lifecycle.touch()
    assert.equal(emits, 1)

    lifecycle.touch(true)
    assert.equal(emits, 2)
  })

  it('生命周期: 暂停时长在恢复与取消时累计', async () => {
    const lifecycle = createTaskLifecycle({ emit: () => {} })

    lifecycle.begin()
    lifecycle.pause()
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.ok(lifecycle.pausedMs() >= 20)

    lifecycle.resume()
    const afterResume = lifecycle.pausedMs()
    assert.ok(afterResume >= 20)

    lifecycle.pause()
    await new Promise((resolve) => setTimeout(resolve, 20))
    lifecycle.cancel()
    assert.ok(lifecycle.pausedMs() >= afterResume + 10)
  })
})

describe('IPC 通道描述表', () => {
  it('IPC: 通道唯一且格式一致', async () => {
    const invokes = Object.values(IPC_INVOKE)
    const events = Object.values(IPC_EVENTS)
    const sends = Object.values(IPC_SEND)
    const all = [...invokes, ...events, ...sends]

    assert.equal(new Set(all).size, all.length, '通道不能重复')
    assert.ok(invokes.length > 0)

    for (const channel of all) {
      assert.match(channel, /^[a-z-]+:[a-z-]+$/, `通道格式不对: ${channel}`)
    }
  })

  it('IPC: main 注册与描述表一一对应', async () => {
    const dir = join(process.cwd(), 'src/main/ipc')
    const registered = new Set<string>()

    for (const name of await readdir(dir)) {
      if (!name.endsWith('.ipc.ts')) continue

      const source = await readFile(join(dir, name), 'utf-8')

      for (const match of source.matchAll(/handle\(\s*'([A-Za-z]+)'/g)) {
        registered.add(match[1])
      }
    }

    // 漏注册、多注册或把通道字符串当方法名都会在这里失败
    assert.deepEqual(
      [...registered].sort(),
      Object.keys(IPC_INVOKE).sort(),
      'main 的 handle() 方法与 IPC_INVOKE 不一致',
    )
  })
})
