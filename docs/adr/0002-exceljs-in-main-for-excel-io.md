# 0002 主进程统一使用 ExcelJS 处理 Excel 读写并仅支持 `.xlsx`

此前渲染层使用 `xlsx@0.20.3`（SheetJS 社区版）读取 Excel，但该版本不支持写入单元格样式，且把前端 `excel-parse-page` 产物撑大到近 900 KB。我们决定彻底移除 `xlsx`，全面迁移至 `exceljs`，并将 `.xlsx` 的读取与带样式导出全部收敛到主进程（`src/main/services/excel/`），渲染层仅通过 IPC 交换工作表二维矩阵。

## Considered Options

- **保留 SheetJS 读取 + 主进程 ExcelJS 导出（双库并存）**：被拒绝。项目需要同时维护两套 Excel 依赖，且前端仍需打包约 850 KB 的 SheetJS。
- **渲染层引入 `xlsx-js-style`**：被拒绝。基于旧版 SheetJS 0.18.5 分支，维护活跃度低。

## Consequences

- `exceljs` 仅支持 `.xlsx`（OOXML），不再直接支持旧版 `.xls`（Excel 97–2003 二进制格式）；上传区明确限制为 `.xlsx`，遇到 `.xls` 时提示用户先另存为 `.xlsx`。
- 渲染层零 Excel 依赖，无需 Vite Node polyfill；Vitest 回归测试（`tests/excel/excel.test.ts`）可直接在 Node 环境验证真实读写链路。
