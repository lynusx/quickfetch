# 0006 历史记录采用不可变主载荷与可变轻量摘要 Sidecar 分离写盘

QuickFetch 的扫描历史与 Excel 解析历史均按「完整记录 `<id>.json` + 列表摘要 `<id>.json.summary.json`」双文件持久化。其中 Excel 解析记录的 `<id>.json` 包含完整二维工作表矩阵（常达 10–40 MB），扫描历史记录包含数万条图片路径。此前每次重命名或勾选 Excel 筛选条件（400ms 防抖）都会反序列化、修改并原子重写整个 `<id>.json` 主文件，且两套历史 store 各自裸写无串行锁队列，并发操作易互相覆盖。

我们决定在统一的 `FileRecordArchive` 内核（`src/main/utils/recordArchive.ts`）中将 `<id>.json` 视为写入后不可变的主载荷，并将可变元数据（自定义名称 `name`、Excel 筛选快照 `filter`）收敛到约 1 KB 的 `.summary.json` sidecar 中通过串行写锁原子更新；调用 `readRecord(id)` 加载完整记录时，以 `.summary.json` 中的最新可变元数据优先合并覆盖。

## Considered Options

- **继续同时重写主文件与 sidecar（仅补写锁）**：被拒绝。在 10–40 MB Excel 历史记录上，每次勾选线别/不良项/工序都会阻塞主进程做 `JSON.parse` / `JSON.stringify` 与数十 MB 磁盘写盘，真机交互卡顿且放大退出期半写风险。
- **引入 SQLite 存储历史**：被拒绝。当前桌面端仅维护百条以内本地历史，引入原生模块会显著增加 Electron 跨平台打包与 Vitest 回归成本。

## Consequences

- `renameRecord` 与 `updateFilter` 退化为 O(1 KB) 原子写盘，且受串行写锁保护，并发修改不再丢更新或令摘要失步。
- 磁盘上既有旧历史文件（若缺少或损坏 `.summary.json`）读取时自动回落到 `<id>.json`，首次重命名或更新筛选时自动补写 sidecar，零迁移成本。
- 未来维护者排查历史文件时需知晓：最新的自定义名称与 Excel 筛选快照以 `.summary.json` 为准，`<id>.json` 保留初始导入时的完整载荷。
