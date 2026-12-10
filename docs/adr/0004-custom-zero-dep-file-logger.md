# 0004 沿用零依赖自研五级 FileLogger 而非第三方日志库

现场运行环境与开发环境隔离，排障高度依赖真机日志。我们决定继续在自研零依赖的 `src/main/services/log/` 上做定向增强（扩展为 `fatal` / `error` / `warn` / `info` / `debug` 五级、`fatal` 与 `error` 始终落盘、按边界与决策点补齐原始数据与完整堆栈、单文件 20 MB 自动切分、纯日期命名 `YYYY-MM-DD.log`），而不引入 `electron-log`、`pino` 或 `winston`。自研实现已深度贴合本仓库的主进程 CJS 打包、`erasableSyntaxOnly` 约束、Vitest 无磁盘副作用单例、编译期穷举的 IPC 参数/返回摘要与渲染层限流机制；排障效率的瓶颈在于关键边界与外部命令原始数据的埋点覆盖，而非日志库本身。

## Considered Options

- **引入 `electron-log`**：被拒绝。与现有按天滚动、清理和 `electron-updater` 桥接高度重叠，且仍需维护自研的 IPC 摘要与渲染层限流层。
- **引入 `pino` / `winston`**：被拒绝。`pino` 的 worker transport 在 Electron CJS 打包下存在额外适配成本，`winston` 体积偏重且不解决业务字段与原始数据采集问题。
- **为每个函数机械打日志**：被拒绝。扫描数万张图片与 Excel 逐行解析属于高频热路径，逐函数打日志会制造大量 I/O 噪音并淹没关键判定线索。

## Consequences

- 关闭「调试日志」开关时，`fatal` 与 `error` 级别日志仍会落盘，保证真机崩溃与关键失败有据可查；`warn` / `info` / `debug` 随调试开关控制。
- 清理过期日志时需同时兼容新版 `YYYY-MM-DD(.N)?.log` 与历史 `quickfetch-YYYY-MM-DD.log`。
