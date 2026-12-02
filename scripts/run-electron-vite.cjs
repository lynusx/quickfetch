#!/usr/bin/env node
// 部分 IDE（VS Code / Cursor 等 Electron 宿主）会在终端或子进程中注入
// ELECTRON_RUN_AS_NODE=1，导致 electron-vite 拉起 Electron 时以纯 Node 模式运行，
// 主进程中 require('electron') 返回二进制路径而非 API 对象（electron.app 为 undefined）。
// 这里在启动 electron-vite 前剥离该环境变量，同时兼容 macOS / Windows。
const { spawn } = require('node:child_process')
const { dirname, join } = require('node:path')

const electronViteDir = dirname(require.resolve('electron-vite/package.json'))
const cliPath = join(electronViteDir, 'bin/electron-vite.js')

const env = { ...process.env }
delete env['ELECTRON_RUN_AS_NODE']

const child = spawn(process.execPath, [cliPath, ...process.argv.slice(2)], {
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
