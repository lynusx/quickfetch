#!/usr/bin/env node
/**
 * 校验并提取 CHANGELOG.md 中指定版本的发布说明。
 *
 * 标题匹配规则（二级标题，忽略代码块与 HTML 注释内的内容）：
 *   ## v3.9.0
 *   ## v3.9.0 - 2026-12-10
 *   ## [3.9.0] - 2026-12-10
 *
 * 用法：
 *   node scripts/release-notes.cjs --version v3.9.0 --check
 *   node scripts/release-notes.cjs --version v3.9.0 --ref <sha> --check
 *   node scripts/release-notes.cjs --version v3.9.0 --out release/notes.md
 */
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const PREFIX = '[release-notes]'

const fail = (title, detail) => {
  console.error(`${PREFIX} ${title}`)
  if (detail) console.error(detail)
  process.exit(1)
}

const printHelp = () => {
  console.log(
    [
      '用法: node scripts/release-notes.cjs --version <vX.Y.Z> [--ref <sha>] [--out <path>] [--check]',
      '',
      '选项:',
      '  --version <v>   目标版本号（必填，支持 x.y.z 或 vX.Y.Z，支持 --version=v）',
      '  --ref <sha>     从指定 git ref 读取 CHANGELOG.md（默认读取工作区文件）',
      '  --out <path>    将提取的发布说明写入指定文件',
      '  --check         仅校验章节是否存在且非空',
      '  -h, --help      显示此帮助信息',
    ].join('\n'),
  )
}

const takeValue = (argv, index, flag) => {
  const value = argv[index + 1]
  if (!value || value.startsWith('-')) {
    fail(`参数 ${flag} 缺少值。`)
  }
  return value
}

const parseArgs = (argv) => {
  const opts = { version: '', ref: '', out: '', check: false }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      printHelp()
      process.exit(0)
    } else if (arg === '--version') {
      opts.version = takeValue(argv, i, '--version')
      i += 1
    } else if (arg.startsWith('--version=')) {
      opts.version = arg.slice('--version='.length)
    } else if (arg === '--ref') {
      opts.ref = takeValue(argv, i, '--ref')
      i += 1
    } else if (arg.startsWith('--ref=')) {
      opts.ref = arg.slice('--ref='.length)
    } else if (arg === '--out') {
      opts.out = takeValue(argv, i, '--out')
      i += 1
    } else if (arg.startsWith('--out=')) {
      opts.out = arg.slice('--out='.length)
    } else if (arg === '--check') {
      opts.check = true
    } else {
      fail(`未知参数：${arg}（使用 --help 查看用法）`)
    }
  }

  return opts
}

const normalizeVersion = (raw) => {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^v/, '')
  if (!/^\d+\.\d+\.\d+$/.test(cleaned)) {
    fail(`版本号 "${raw}" 不是合法的 x.y.z（或 vX.Y.Z）格式。`)
  }
  return cleaned
}

const readChangelog = (ref) => {
  if (ref) {
    try {
      return execFileSync('git', ['show', `${ref}:CHANGELOG.md`], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch {
      fail(
        `提交 ${ref} 中缺少 CHANGELOG.md。`,
        '请在发版提交中包含仓库根目录的 CHANGELOG.md 并填写本版更新重点。',
      )
    }
  }

  const filePath = path.join(root, 'CHANGELOG.md')
  if (!fs.existsSync(filePath)) {
    fail(
      '仓库根目录缺少 CHANGELOG.md。',
      '请先创建 CHANGELOG.md 并填写本版更新重点。',
    )
  }
  return fs.readFileSync(filePath, 'utf8')
}

const extractVersionSection = (markdown, targetVersion) => {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  let inFence = false
  let inComment = false
  let capturing = false
  const captured = []

  const headingPattern = /^##\s+\[?v?(\d+\.\d+\.\d+)\]?(?:\s.*)?$/

  for (const line of lines) {
    const trimmed = line.trim()

    if (!inComment && /^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence
      if (capturing) captured.push(line)
      continue
    }

    if (!inFence) {
      if (inComment) {
        if (trimmed.includes('-->')) inComment = false
        if (capturing) captured.push(line)
        continue
      }

      if (trimmed.startsWith('<!--')) {
        if (!trimmed.includes('-->')) inComment = true
        if (capturing) captured.push(line)
        continue
      }

      if (line.startsWith('## ')) {
        const match = headingPattern.exec(trimmed)
        if (capturing) break
        if (match && match[1] === targetVersion) {
          capturing = true
          continue
        }
      }
    }

    if (capturing) captured.push(line)
  }

  if (!capturing) return null

  const body = captured.join('\n').trim()
  const visible = body.replace(/<!--[\s\S]*?-->/g, '').trim()
  return visible ? body : ''
}

const main = () => {
  const opts = parseArgs(process.argv.slice(2))
  if (!opts.version) {
    fail('缺少必填参数 --version（例如 --version v3.9.0）。')
  }

  const version = normalizeVersion(opts.version)
  const content = readChangelog(opts.ref)
  const notes = extractVersionSection(content, version)

  if (notes === null) {
    fail(
      `CHANGELOG.md 中未找到 v${version} 的更新说明。`,
      `请在 CHANGELOG.md 中添加 "## v${version}" 章节并填写更新重点（建议用 docs: 提交以免再次递增版本号），重新打 tag 后再推送。`,
    )
  }

  if (notes === '') {
    fail(
      `CHANGELOG.md 中 v${version} 章节内容为空。`,
      `请在 "## v${version}" 下补充本次发版的更新重点后再推送 tag。`,
    )
  }

  if (opts.out) {
    const outPath = path.resolve(root, opts.out)
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, `${notes}\n`, 'utf8')
  }

  if (opts.check) {
    console.log(`${PREFIX} 校验通过：CHANGELOG.md 已包含 v${version} 更新说明`)
  } else if (!opts.out) {
    process.stdout.write(`${notes}\n`)
  }
}

main()
