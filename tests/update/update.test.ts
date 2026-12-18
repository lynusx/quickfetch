import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizePreferences } from '../../src/main/services/settings'
import { summarizeIpcArgs } from '../../src/main/ipc/log-summary'
import {
  describeUpdateError,
  isTransientCheckError,
} from '../../src/main/services/update/errors'
import { detectInstallModeFromDir } from '../../src/main/services/update/installMode'
import {
  describeTaskBlock,
  describeUnpackagedDisabledMessage,
  initialState,
  reduceUpdateState,
} from '../../src/main/services/update/state'
import { describe, it } from 'vitest'
import { createTempDirFactory } from '../helpers/tempDir'

const makeTempDir = createTempDirFactory()

describe('自动更新', () => {
  it('自动更新: 安装方式按卸载器判断', async () => {
    const dir = await makeTempDir('qf-update-mode-')

    assert.equal(detectInstallModeFromDir(dir, 'QuickFetch'), 'portable')

    await writeFile(join(dir, 'Uninstall QuickFetch.exe'), '')

    assert.equal(detectInstallModeFromDir(dir, 'QuickFetch'), 'installed')
  })

  it('自动更新: 偏好默认开启且严格布尔', async () => {
    assert.equal(normalizePreferences(undefined).updateAutoCheckEnabled, true)
    assert.equal(
      normalizePreferences({ updateAutoCheckEnabled: false })
        .updateAutoCheckEnabled,
      false,
    )
    assert.equal(
      normalizePreferences({ updateAutoCheckEnabled: 'false' as never })
        .updateAutoCheckEnabled,
      true,
    )
  })

  it('自动更新: 状态机与任务阻塞', async () => {
    let state = initialState('3.4.0', 'installed')

    assert.equal(state.phase, 'idle')

    state = reduceUpdateState(state, {
      type: 'check-started',
      manual: true,
      at: 1,
    })
    assert.equal(state.phase, 'checking')
    assert.equal(state.lastCheckManual, true)

    state = reduceUpdateState(state, {
      type: 'update-available',
      version: '3.5.0',
      releaseDate: null,
      at: 2,
    })
    assert.equal(state.phase, 'available')
    assert.equal(state.availableVersion, '3.5.0')

    state = reduceUpdateState(state, {
      type: 'download-started',
      silent: true,
    })
    assert.equal(state.silentDownload, true)
    state = reduceUpdateState(state, {
      type: 'download-progress',
      percent: 42.4,
      transferred: 10,
      total: 100,
      bytesPerSecond: 5,
    })
    assert.equal(state.percent, 42)
    assert.equal(state.silentDownload, true)

    state = reduceUpdateState(state, { type: 'downloaded' })
    assert.equal(state.phase, 'downloaded')
    assert.equal(state.silentDownload, false)
    assert.equal(state.canInstall, true)

    state = reduceUpdateState(state, {
      type: 'tasks',
      blocked: true,
      reason: '有任务',
    })
    assert.equal(state.canInstall, false)

    state = reduceUpdateState(state, {
      type: 'tasks',
      blocked: false,
      reason: null,
    })
    assert.equal(state.canInstall, true)

    let portable = initialState('3.4.0', 'portable')

    portable = reduceUpdateState(portable, {
      type: 'update-available',
      version: '3.5.0',
      releaseDate: null,
      at: 1,
    })
    portable = reduceUpdateState(portable, { type: 'downloaded' })
    assert.equal(portable.canInstall, false, '免安装版任何时候都不能自动安装')
  })

  it('自动更新: 任务闸门文案', async () => {
    assert.equal(describeTaskBlock(false, false).blocked, false)
    assert.match(describeTaskBlock(true, false).reason ?? '', /扫描任务/)
    assert.match(describeTaskBlock(false, true).reason ?? '', /复制任务/)
    assert.match(describeTaskBlock(true, true).reason ?? '', /扫描和复制/)
  })

  it('自动更新: 未打包禁用文案区分开发模式与未打包版本', () => {
    assert.equal(
      describeUnpackagedDisabledMessage(true),
      '开发模式不支持自动更新',
    )
    assert.equal(
      describeUnpackagedDisabledMessage(false),
      '未打包版本不支持自动更新',
    )
  })

  it('自动更新: IPC 摘要不记录参数', async () => {
    assert.deepEqual(summarizeIpcArgs('checkForUpdates', []), {})
    assert.deepEqual(summarizeIpcArgs('installUpdate', []), {})
  })

  it('自动更新: 瞬时错误重试与文案', async () => {
    assert.equal(
      isTransientCheckError(new Error('500 "method: GET"')),
      true,
      '发版后 CDN 的 5xx 应重试',
    )
    assert.equal(
      isTransientCheckError(new Error('net::ERR_HTTP_RESPONSE_CODE_FAILURE')),
      true,
    )
    assert.equal(
      isTransientCheckError(new Error('404 Not Found')),
      false,
      '缺 latest.yml 重试没有意义',
    )

    assert.match(
      describeUpdateError(new Error('500 "method: GET"')),
      /GitHub 暂时不可用/,
    )
    assert.match(
      describeUpdateError(new Error('getaddrinfo ENOTFOUND github.com')),
      /无法连接 GitHub Releases/,
    )
    assert.match(
      describeUpdateError(new Error('404 Not Found')),
      /缺少更新信息/,
    )
    assert.match(
      describeUpdateError(
        new Error(
          "ENOENT: no such file or directory, open 'C:\\Users\\demo\\QuickFetch\\resources\\app-update.yml'",
        ),
      ),
      /免安装版不支持自动检查更新/,
    )
    assert.ok(
      !describeUpdateError(
        new Error(
          "ENOENT: no such file or directory, open 'C:\\Users\\demo\\QuickFetch\\resources\\app-update.yml'",
        ),
      ).includes('C:\\Users'),
      '不应把本机绝对路径暴露给用户',
    )
    assert.match(
      describeUpdateError(
        new Error(
          "ENOENT: no such file or directory, open 'C:\\Users\\demo\\other.yml'",
        ),
      ),
      /更新所需文件缺失/,
    )
    assert.ok(
      !describeUpdateError(
        new Error("EUNKNOWN: failed, open 'C:\\secret\\file'"),
      ).includes('C:\\secret'),
      '兜底报错同样剥离本机路径',
    )
  })
})
