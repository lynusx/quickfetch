# 0005 通过重启前标记与启动最早期无锁删除实现存储空间清理

QuickFetch 在 Windows 上同时持久化 `%APPDATA%\QuickFetch`（配置、历史、日志）、`%LOCALAPPDATA%\QuickFetch\chromium`（Chromium 缓存与 `Local Storage` 等运行态目录）与 `%LOCALAPPDATA%\quickfetch-updater`（更新下载缓存）。由于应用运行期间 Chromium 子进程对缓存目录持有独占文件锁（直接 `fs.rm` 会触发 `EBUSY`），且 `before-quit` 钩子会回写未完成扫描历史与日志，我们决定将「清理缓存」与「清空数据」统一设计为：校验无运行中任务 → 写入待清理标记 → 跳过退出回写并调用 `app.relaunch()` + `app.exit(0)` → 在新进程 `app.whenReady()`、日志初始化与配置加载之前完成无锁删除。

## Considered Options

- **运行时直接 `fs.rm` 删除目录**：被拒绝。Windows 上 Chromium `Cache` / `GPUCache` / `Local Storage` 存在独占锁，运行中删除会部分失败并留下半清理状态。
- **仅调用 `session.defaultSession.clearCache()` 不重启**：被拒绝。无法清理 `GPUCache`、`ShaderCache` 与部分残留文件，也无法在清空数据时安全复位已加载的内存态配置与历史。

## Consequences

- 「清理缓存」保留 `sessionData/Local Storage`（以及 `settings.json`、`history/`、`logs/`），确保用户配置、历史记录与渲染层本地状态不受影响；「清空数据」则连同 `userData` 与整个 `sessionData` 一并清除，恢复首次安装初始态。
- 重启路径必须设置清理退出标志以绕过 `before-quit` 的历史/日志回写，并直接 `app.exit(0)` 避免与新进程竞争单实例锁；新进程启动时 `resolveStorageDirs()` 必须直接解析独立的 `%LOCALAPPDATA%\QuickFetch\chromium`（且 `app.setPath('sessionData', ...)` 先于任何 `app.getPath('sessionData')` 调用），防止退回默认 `userData` 导致漏清缓存。
