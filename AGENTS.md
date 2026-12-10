# AGENTS.md

1. **三方体验与回归底线**：每次修改都应同时提升用户体验、开发体验与代码可读性（便于人与 AI 理解），且不得静默破坏现有功能；封装或替换交互组件时，必须保留原有交互行为（如 Tooltip、事件与 `ref` 透传）。
2. **布局自解释**：删除常驻的多余标签、次要徽章和解释性文字，让布局与层级本身传达含义；若删完后界面难以理解，直接重新设计布局（不适用按需触发的功能性提示，如悬停详情与错误反馈）。

## 代码库硬坑与文档索引

- **Git Hook 自动递增版本**：`feat:` / `fix:` 提交会由 `.husky/commit-msg` + `post-commit` 自动递增 `package.json` 版本并 amend，提交前勿留未暂存的 `package.json` 改动。
- **TS 与路径约束**：`tsconfig.node.json` 启用 `erasableSyntaxOnly`（主进程与 `shared` 禁用 `enum`、`namespace` 与参数属性）；`@shared/*` 别名仅渲染层可用。
- **并发与探测契约**：`src/main/utils/limiter.ts` 不可嵌套调用（并发降为 1 时死锁）；`ShareState` 严格区分 `null`（未探测）与 `''`（已探测无共享）。
- **测试与校验**：回归测试统一走 `pnpm verify`（Vitest + Electron stub），改动后常规跑 `pnpm typecheck && pnpm lint && pnpm verify`。
- **参考文档**：术语见 [GLOSSARY.md](./GLOSSARY.md)，架构与目录见 [docs/architecture.md](./docs/architecture.md)，扫描路径规范见 [docs/scan-paths.md](./docs/scan-paths.md)，关键权衡见 [docs/adr/](./docs/adr/)。
