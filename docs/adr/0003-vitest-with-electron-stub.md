# 0003 使用 Vitest 与 Electron Alias Stub 运行逻辑级回归测试

此前逻辑回归测试集中在单文件 `scripts/verify-fixes.ts`（6,000+ 行），通过自研脚本 `scripts/verify-run.mjs` 从 `node_modules/.pnpm` 扫描 `esbuild` 打包并在运行时将 `electron` 指向 4 个导出的空壳。随着套件增至 29 组，单文件缺少用例过滤、watch 模式与文件级隔离，且 `.pnpm` 目录扫描对包管理器布局高度敏感。我们决定引入 Vitest 统一替代 `verify-run.mjs`，通过 `vitest.config.ts` 的 `resolve.alias` 将 `electron` 映射到独立的 stub 模块，并保留 `pnpm verify` 入口指向 `vitest run`。

## Considered Options

- **继续维护自研 `scripts/verify-run.mjs`**：被拒绝。持续给自研脚本补过滤、隔离与 esbuild 定位是在重造测试运行器，且无法按业务模块拆分测试文件。
- **在真实 Electron 进程中运行测试（如 Playwright / electron-mocha）**：被拒绝。当前 150 个回归用例全部验证纯逻辑、文件系统与状态契约，启动 Electron 进程会显著拖慢本地与 CI 反馈速度，并引入额外图形环境依赖。

## Consequences

- `pnpm verify`（CI 与本地校验入口）保持不变，同时支持 `pnpm verify -t <关键词>` 按套件或用例过滤；后续新测试可直接按模块新增 `*.test.ts`。
- 若主进程新增对 `electron` 其它 API 的直接导入，只需在共享 stub（`tests/stubs/electron.ts`）中补充对应导出即可。
