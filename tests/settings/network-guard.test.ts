import assert from 'node:assert/strict'
import { requiresNetworkGuard } from '../../src/renderer/features/scan/networkGuardStore'
import { describePrefixFailure } from '../../src/main/services/scanner/diagnosis'
import { defaultSettings } from '../../src/main/services/settings'
import {
  createRendererSettingsStore,
  selectCategoryError,
} from '../../src/renderer/features/settings/settingsStore'
import {
  decodeWindowsConsoleOutput,
  evaluateCategoryNetwork,
  extractUncHost,
  parseNetshWifiSsid,
  resolveMockNetworkEnv,
} from '../../src/main/utils/networkEnv'
import { describe, it } from 'vitest'

describe('网络前置守卫与品类错误隔离', () => {
  it('网络前置守卫: 解析中英文 netsh 输出与 UNC 主机提取', () => {
    const zhOutput = [
      '系统上有 1 个接口:',
      '    名称                   : WLAN 3',
      '    状态                   : 已连接',
      '    SSID                   : JA-PDA',
      '    BSSID                  : aa:bb:cc:dd:ee:ff',
    ].join('\r\n')
    assert.equal(parseNetshWifiSsid(zhOutput), 'JA-PDA')

    const enOutput = [
      'There is 1 interface on the system:',
      '    Name                   : Wi-Fi',
      '    State                  : connected',
      '    SSID                   : JA-PC',
      '    BSSID                  : 11:22:33:44:55:66',
    ].join('\n')
    assert.equal(parseNetshWifiSsid(enOutput), 'JA-PC')

    const disconnected = [
      '    Name                   : Wi-Fi',
      '    State                  : disconnected',
      '    SSID                   : JA-PDA',
    ].join('\n')
    assert.equal(parseNetshWifiSsid(disconnected), null)

    // 模拟简体中文 Windows CP936/GBK 编码字节流（“名称 : WLAN 5 / 状态 : 已连接 / SSID : JA-PDA”）
    const gbkBytes = Buffer.from([
      // "    名称 : WLAN 5\r\n"
      0x20, 0x20, 0x20, 0x20, 0xc3, 0xfb, 0xb3, 0xc6, 0x20, 0x3a, 0x20, 0x57,
      0x4c, 0x41, 0x4e, 0x20, 0x35, 0x0d, 0x0a,
      // "    状态 : 已连接\r\n"
      0x20, 0x20, 0x20, 0x20, 0xd7, 0xb4, 0xcc, 0xac, 0x20, 0x3a, 0x20, 0xd2,
      0xd1, 0xc1, 0xac, 0xbd, 0xd3, 0x0d, 0x0a,
      // "    SSID : JA-PDA\r\n"
      0x20, 0x20, 0x20, 0x20, 0x53, 0x53, 0x49, 0x44, 0x20, 0x3a, 0x20, 0x4a,
      0x41, 0x2d, 0x50, 0x44, 0x41, 0x0d, 0x0a,
    ])
    const decodedGbk = decodeWindowsConsoleOutput(gbkBytes)
    assert.equal(decodedGbk.encoding, 'gb18030')
    assert.equal(parseNetshWifiSsid(decodedGbk.text), 'JA-PDA')

    // UTF-8 字节流应直接按 utf-8 解码
    const utf8Bytes = Buffer.from(zhOutput, 'utf-8')
    const decodedUtf8 = decodeWindowsConsoleOutput(utf8Bytes)
    assert.equal(decodedUtf8.encoding, 'utf-8')
    assert.equal(parseNetshWifiSsid(decodedUtf8.text), 'JA-PDA')

    assert.equal(
      extractUncHost('\\\\10.108.164.2\\qj-dc-el\\DC'),
      '10.108.164.2',
    )
    assert.equal(extractUncHost('D:\\桌面\\森标'), null)

    assert.equal(resolveMockNetworkEnv(undefined), null)
    assert.deepEqual(resolveMockNetworkEnv('offline'), {
      online: false,
      wifiSsid: null,
    })
    assert.deepEqual(resolveMockNetworkEnv('wired'), {
      online: true,
      wifiSsid: null,
    })
    assert.deepEqual(resolveMockNetworkEnv('JA-PDA'), {
      online: true,
      wifiSsid: 'JA-PDA',
    })
  })

  it('网络前置守卫: EL 与三类机台按 ADR-0001 判定', () => {
    // EL: 在 JA-PDA 或断网时拦截，在 JA-PC 或有线时放行
    const elOnPda = evaluateCategoryNetwork('el', {
      online: true,
      wifiSsid: 'JA-PDA',
    })
    assert.equal(elOnPda.ok, false)
    assert.equal(
      elOnPda.message,
      '当前连接的是 [JA-PDA] 网络，请先切换至办公网络（如 [JA-PC] 或有线网络）后再重试。',
    )
    assert.equal(
      evaluateCategoryNetwork('el', { online: false, wifiSsid: null }).ok,
      false,
    )
    assert.equal(
      evaluateCategoryNetwork('el', { online: true, wifiSsid: 'JA-PC' }).ok,
      true,
    )
    assert.equal(
      evaluateCategoryNetwork('el', { online: true, wifiSsid: null }).ok,
      true,
    )

    // 三类机台: 仅在 JA-PDA 下放行，JA-PC / 有线 / 断网均拦截
    for (const cat of ['lxt', 'pl', 'aoi'] as const) {
      assert.equal(
        evaluateCategoryNetwork(cat, { online: true, wifiSsid: 'JA-PDA' }).ok,
        true,
      )
      const onPc = evaluateCategoryNetwork(cat, {
        online: true,
        wifiSsid: 'JA-PC',
      })
      assert.equal(onPc.ok, false)
      assert.equal(
        onPc.message,
        '当前连接的是 [JA-PC] 网络，请先将网络切换至 [JA-PDA] 后再重试。',
      )
      const onWired = evaluateCategoryNetwork(cat, {
        online: true,
        wifiSsid: null,
      })
      assert.equal(onWired.ok, false)
      assert.equal(
        onWired.message,
        '当前连接的是 [有线] 网络，请先将网络切换至 [JA-PDA] 后再重试。',
      )
      assert.equal(
        evaluateCategoryNetwork(cat, { online: false, wifiSsid: null }).ok,
        false,
      )
    }
  })

  it('错误归因: EL 不可达文案提示办公网络而非 JA-PDA', () => {
    const failure = describePrefixFailure({
      statuses: ['unreachable'],
      layer: 'EL',
      category: 'el',
      network: { subject: 'B01-A', quote: true },
      auth: {
        subject: '\\\\10.108.164.2\\qj-dc-el\\DC\\B01-A\\EL',
        quote: true,
      },
      denied: { subject: 'B01-A/EL', quote: true },
    })
    assert.ok(failure)
    assert.equal(failure.unreachable, 'network')
    assert.ok(failure.reason.includes('JA-PC'))
    assert.ok(!failure.reason.includes('JA-PDA'))
  })

  it('设置 Store: 品类入口报错按 category 隔离且 clearEntry 生效', async () => {
    const base = defaultSettings()
    const store = createRendererSettingsStore({
      readSettings: async () => base,
      setupEntryRoot: async (category) => {
        if (category === 'el') throw new Error('EL 目录不可达')
        return { settings: base, added: 0, removed: 0, relocated: 0 }
      },
      refreshEntryMachines: async () => ({
        settings: base,
        added: 0,
        removed: 0,
        relocated: 0,
      }),
      clearEntryRoot: async () => base,
      reprobeShares: async () => base,
      setHistoryLimit: async () => base,
      setExcelHistoryLimit: async () => base,
      savePreferences: async () => base,
      setTypeCatalog: async () => base,
    })

    await store.getState().setupEntry('el', '\\\\10.108.164.2\\qj-dc-el\\DC')
    assert.ok(
      selectCategoryError('el')(store.getState())?.includes('EL 目录不可达'),
    )
    assert.equal(selectCategoryError('aoi')(store.getState()), null)
    assert.equal(selectCategoryError('lxt')(store.getState()), null)
    assert.equal(selectCategoryError('pl')(store.getState()), null)
    assert.equal(store.getState().error, null)

    const cleared = await store.getState().clearEntry('el')
    assert.equal(cleared, true)
    assert.equal(selectCategoryError('el')(store.getState()), null)
  })

  it('ADR-0001 策略矩阵: 4 品类 × 5 动作前置守卫判定穷举一致', () => {
    assert.equal(requiresNetworkGuard('el', 'setup-entry'), true)
    assert.equal(requiresNetworkGuard('el', 'refresh-entry'), true)
    assert.equal(requiresNetworkGuard('el', 'scan'), true)
    assert.equal(requiresNetworkGuard('el', 'copy'), true)

    assert.equal(requiresNetworkGuard('aoi', 'setup-entry'), false)
    assert.equal(requiresNetworkGuard('aoi', 'refresh-entry'), false)
    assert.equal(requiresNetworkGuard('aoi', 'scan'), true)
    assert.equal(requiresNetworkGuard('aoi', 'copy'), true)

    for (const cat of ['lxt', 'pl'] as const) {
      assert.equal(requiresNetworkGuard(cat, 'setup-entry'), false)
      assert.equal(requiresNetworkGuard(cat, 'refresh-entry'), true)
      assert.equal(requiresNetworkGuard(cat, 'scan'), true)
      assert.equal(requiresNetworkGuard(cat, 'copy'), true)
      assert.equal(requiresNetworkGuard(cat, 'reprobe'), true)
    }
  })
})
