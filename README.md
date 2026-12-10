# QuickFetch（秒取）

面向内部全工序的缺陷图片批量抓取与 Excel 数据解析桌面工具，基于 Electron + React + Mantine（Windows x64）。

## 开发启动

环境要求：Node.js `^24`（见 `package.json` 的 `engines.node`）、pnpm `12.26.0`（见 `packageManager`）。

```bash
pnpm install
pnpm dev            # electron-vite 起渲染层 dev server 并拉起 Electron（默认放行网络前置守卫）
pnpm dev:pda        # 模拟连接 JA-PDA 质量专用内网（等价于 pnpm dev --wifi=JA-PDA）
pnpm dev:pc         # 模拟连接 JA-PC 办公网络（等价于 pnpm dev --wifi=JA-PC）
pnpm dev:wired      # 模拟有线办公网络（等价于 pnpm dev --wifi=wired）
pnpm dev:offline    # 模拟断网环境（等价于 pnpm dev --wifi=offline）
pnpm start          # 预览上一次 pnpm build 的产物（改完源码需重新 build）
```

> 开发环境默认不拦截网络前置守卫；需要本地联调网络切换拦截弹窗时，可使用上述快捷命令或直接传入 `--wifi=<值>`（如 `pnpm dev --wifi=JA-PDA`、`pnpm dev --wifi=wired`）。生产包（Windows）忽略该参数，始终按本机真实联网状态与 WiFi 检测。

常用校验命令：

```bash
pnpm typecheck      # TypeScript 类型检查
pnpm lint           # ESLint + Stylelint
pnpm format:check   # Prettier 格式检查（自动修复用 pnpm format:fix）
pnpm verify         # 核心逻辑验证脚本
pnpm knip           # 未使用文件/导出检查
```

> 版本管理器提示找不到 Node 时，执行 `fnm install 24` 或 `nvm install 24`；版本不符时 `pnpm install`、`pnpm dev` 会直接中止并给出提示。
>
> 若启动报 `Electron uninstall`，说明依赖的安装脚本被 pnpm 跳过；`pnpm dev` 会通过 `scripts/ensure-electron.cjs` 自动补下载。

## 常见问题排查

### Windows：`pnpm dev` 启动即退出，退出码 `2147483651`

现象：Vite 的 main / preload 都编译成功、dev server 也起来了，随后 Electron 静默退出，终端只剩 `ELIFECYCLE Command failed with exit code 2147483651.`，没有窗口，也没有主进程日志。

`2147483651` 即 `0x80000003`（`STATUS_BREAKPOINT`），Electron 在执行 `out/main/index.cjs` 之前就崩溃了。最常见原因是项目目录的文件被标成了 **Low 完整性级别（Low Mandatory Level）**，导致 Chromium 沙箱初始化失败。

排查（在项目根目录执行）：

```powershell
# 正常应直接输出 v45.x.x；崩溃或无输出说明 Electron 起不来
node_modules\electron\dist\electron.exe --version

# 仅加 --no-sandbox 才正常 → 确认是沙箱初始化失败（只用于定位，不要当修复）
node_modules\electron\dist\electron.exe --no-sandbox --version

# 出现 "Mandatory Label\Low Mandatory Level" 即为根因
icacls . | findstr Mandatory
```

修复：

```powershell
icacls . /setintegritylevel "(OI)(CI)Medium" /T /C
```

必须加 `/T`（确保 `node_modules\electron\dist\electron.exe` 一并恢复为 Medium）。修完后重新 `pnpm dev`；从该目录复制出去的其它副本需同步处理。

`pnpm dev` / `pnpm start` 会先运行 `scripts/ensure-electron.cjs` 检查 `electron --version`，失败时直接打印上述修复命令；确认环境无误需临时跳过时可设 `QUICKFETCH_SKIP_ELECTRON_CHECK=1`。

> Low 完整性 ACL 通常由受限沙箱工具，或用 `robocopy /COPYALL`、`xcopy /O`、7-Zip「还原文件安全信息」等保留 ACL 的方式搬运目录带入。若修复后再次变回 Low，可用 Process Monitor 过滤 `SetSecurity` 定位修改进程。

### macOS：Electron 启动失败

macOS 没有完整性级别机制，但可能因签名、隔离属性或架构不匹配在打开窗口前退出。按顺序排查：

```bash
# 架构：Apple Silicon 应输出 arm64，Intel 为 x86_64
file node_modules/electron/dist/Electron.app/Contents/MacOS/Electron

# 隔离属性：有输出说明被 Gatekeeper 标记
xattr -p com.apple.quarantine node_modules/electron/dist/Electron.app

# 签名校验
codesign --verify --deep --strict node_modules/electron/dist/Electron.app

# 执行权限
ls -l node_modules/electron/dist/Electron.app/Contents/MacOS/Electron
```

对应处理：

```bash
# 清除下载带来的隔离属性
xattr -dr com.apple.quarantine node_modules/electron/dist/Electron.app

# 开发环境 ad-hoc 重签
codesign --force --deep --sign - node_modules/electron/dist/Electron.app

# 补执行权限
chmod +x node_modules/electron/dist/Electron.app/Contents/MacOS/Electron
```

- 终端显示 `Killed: 9`（退出码 137）基本是签名或隔离属性问题。
- `Bad CPU type in executable` 说明拉到的二进制架构与本机不符，删除 `node_modules/electron` 后重新 `pnpm install`。
- 仍无法启动请查看 Console.app 中 Electron 的报错。

> macOS 仅用于开发调试，打包产物只有 Windows 版（`pnpm dist:win`）。

### 现场运行排错（调试日志）

`error` / `fatal` 级异常默认持续落盘；在应用「设置页」开启**调试日志**（默认关闭，开启即生效）后会额外记录 `warn` / `info` / `debug` 过程日志。日志写入 `%APPDATA%\QuickFetch\logs\YYYY-MM-DD.log`（按天滚动、单文件超过 20 MB 自动切分为 `YYYY-MM-DD.N.log`，保留最近 7 天）。复现问题后可直接点设置页的「打开日志目录」取文件。

## 构建与发版

```bash
pnpm build       # 产物输出到 out/（main、preload、renderer）
pnpm dist:win    # 校验 → build → NSIS 安装包 + 免安装 zip，输出到 release/
```

`release/` 产物说明：

- `QuickFetch-<version>-win-x64.exe`：NSIS 安装版（支持自动更新）
- `QuickFetch-<version>-win-x64.exe.blockmap`：差分更新块映射
- `latest.yml`：`electron-updater` 版本清单
- `QuickFetch-<version>-win-x64.zip`：免安装版（给禁止安装外部应用的机台）

`dist:win` 会先跑 `scripts/check-release.cjs`，要求 `version` 为 `x.y.z`、与 `HEAD` 的 `package.json` 一致且工作区干净。仅在明确需要未提交出包时使用覆盖开关（仍校验版本格式）：

```powershell
$env:SKIP_RELEASE_CHECK=1; pnpm dist:win
```

### 正式发版（Tag 触发 CI）

1. 在 [`CHANGELOG.md`](CHANGELOG.md) 中补充对应版本（如 `## v3.9.0`）的更新重点，并用 `docs:` 或 `chore:` 提交（避免触发 `auto-version.cjs` 再次递增版本号）。
2. 确认提交已在 `main` 分支且 tag 与 `package.json` 的 `version` 一致后打 tag 并推送：

```bash
git tag v3.9.0
git push origin main
git push origin v3.9.0
```

推送 `v*.*.*` tag 时，`.husky/pre-push` 钩子会在本地校验该 tag 对应提交的 `CHANGELOG.md` 是否已写好本版说明（缺失或为空则阻止推送）；推上远端后，`.github/workflows/release.yml` 会执行完整校验、打包，并直接提取 `CHANGELOG.md` 中该版本段落作为 GitHub Release 正文。

## 相关文档

- [`GLOSSARY.md`](GLOSSARY.md)：领域术语表（品类、入口目录、网络环境、Excel 表头与统计块）
- [`docs/adr/`](docs/adr/)：架构决策记录（ADR）
- [`docs/scan-paths.md`](docs/scan-paths.md)：四大品类的扫描路径模板、共享探测与匹配规则
- [`docs/usage.md`](docs/usage.md)：数据持久化、扫描与复制规则、性能档位与环境变量、历史记录、Excel 解析、自动更新
- [`docs/architecture.md`](docs/architecture.md)：目录结构、架构约定、并发硬约束、Mantine v9 UI 约定
- [`CHANGELOG.md`](CHANGELOG.md)：版本更新日志与编写格式
- [`brand/brand-guidelines.md`](brand/brand-guidelines.md)：品牌标志源文件与视觉规范
