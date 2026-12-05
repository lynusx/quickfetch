#!/usr/bin/env node
// 部分 IDE（VS Code / Cursor 等 Electron 宿主）会在终端或子进程中注入
// ELECTRON_RUN_AS_NODE=1，导致 electron-vite 拉起 Electron 时以纯 Node 模式运行，
// 主进程中 require('electron') 返回二进制路径而非 API 对象（electron.app 为 undefined）。
// 这里在启动 electron-vite 前剥离该环境变量，同时解析 `--wifi=<值>` 转为子进程 `WIFI` 环境变量。
const { spawn } = require('node:child_process')
const { dirname, join } = require('node:path')

const electronViteDir = dirname(require.resolve('electron-vite/package.json'))
const cliPath = join(electronViteDir, 'bin/electron-vite.js')

const env = { ...process.env }
delete env['ELECTRON_RUN_AS_NODE']

const forwardArgs = []
const rawArgs = process.argv.slice(2)
const KNOWN_WIFI_VALUES = new Set([
  'offline',
  'wired',
  'ethernet',
  'JA-PDA',
  'JA-PC',
])

const printHelp = () => {
  console.log(
    [
      '用法: node scripts/run-electron-vite.cjs <dev|preview|build> [选项]',
      '',
      '选项:',
      '  --wifi=<值> | --wifi <值>  模拟开发环境网络（offline | wired | ethernet | JA-PDA | JA-PC | 自定义 SSID）',
      '  -h, --help                 显示此帮助信息',
      '',
      '其余参数将透传给 electron-vite。',
    ].join('\n'),
  )
}

const applyWifi = (value) => {
  const trimmed = String(value ?? '').trim()
  if (!trimmed || trimmed.startsWith('-')) {
    console.error(
      '[run-electron-vite] 错误：--wifi 缺少有效值（可用：offline、wired、JA-PDA、JA-PC）。',
    )
    process.exit(1)
  }
  if (!KNOWN_WIFI_VALUES.has(trimmed)) {
    console.warn(
      `[run-electron-vite] 警告：--wifi="${trimmed}" 不是常见预设值（offline / wired / ethernet / JA-PDA / JA-PC），将按自定义 WiFi SSID 模拟。`,
    )
  }
  env['WIFI'] = trimmed
}

for (let i = 0; i < rawArgs.length; i += 1) {
  const arg = rawArgs[i]
  if (arg === '-h' || arg === '--help') {
    printHelp()
    process.exit(0)
  }
  if (arg.startsWith('--wifi=')) {
    applyWifi(arg.slice('--wifi='.length))
    continue
  }
  if (arg === '--wifi') {
    applyWifi(rawArgs[i + 1])
    i += 1
    continue
  }
  forwardArgs.push(arg)
}

const child = spawn(process.execPath, [cliPath, ...forwardArgs], {
  stdio: 'inherit',
  env,
})

child.on('error', (error) => {
  console.error('[run-electron-vite] 启动 electron-vite 失败:', error)
  process.exit(1)
})

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 0)
})
