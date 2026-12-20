# 架构与开发约定

本文档说明 QuickFetch 的代码目录结构、主/渲染进程架构边界、并发硬约束与 UI 约定。

## 目录结构

```text
src/
├── main/                 # 主进程（领域引擎内聚）
│   ├── index.ts          # 窗口创建、应用生命周期
│   ├── ipc/              # 按模块划分的 IPC 注册层（index.ts 聚合各模块 handler）
│   ├── services/         # 核心服务
│   │   ├── appearance.ts # 窗口外观与主题背景同步
│   │   ├── copy/         # 复制任务引擎（平铺复制、命名冲突策略、任务表）
│   │   ├── discovery/    # 机台与快捷方式识别（LXT / PL / AOI / lnk）
│   │   ├── excel/        # Excel 解析与导出服务
│   │   ├── log/          # 按天滚动的调试日志服务
│   │   ├── scanner/      # 扫描任务引擎（任务表、各类 resolver、探测、收图、历史落盘）
│   │   ├── settings/     # 配置管理与环境变量覆盖持久化（userData/settings.json）
│   │   ├── storage/      # 存储空间占用统计与重启启动期无锁清理（见 ADR-0005）
│   │   └── update/       # 自动更新（electron-updater 接线、状态机、安装前任务闸门）
│   └── utils/            # 通用工具（自适应并发采样、并发闸门、原子写、通用文件归档 recordArchive、UNC 路径规范化）
├── preload/index.ts      # contextBridge 暴露 window.electronAPI
├── shared/               # 主进程 ↔ preload ↔ 渲染层共用的类型契约与常量
│                         # （ipc.ts、excelExport.ts、imageExtensions.ts、historyLimit.ts、networkHint.ts、scanCategories.ts）
└── renderer/             # 渲染层（Feature-First 特性优先架构）
    ├── index.html
    ├── main.tsx          # 挂载入口（HashRouter）
    ├── app.tsx           # MantineProvider + DatesProvider + Notifications
    ├── theme.ts          # Mantine v9 全局主题配置（字体栈、组件默认 props）
    ├── index.css         # 全局应用令牌、基线样式、密度变量与共享工具类
    ├── routes/           # 路径常量与懒加载路由表（paths.ts、app-routes.tsx）
    ├── layouts/          # 框架布局（app-layout、app-sidebar 及同名 CSS Modules）
    ├── features/         # 业务特性模块（页面、组件、Hook、Store、样式高内聚）
    │   ├── scan/         # 图片扫描（EL / 力禧特EL / 利珀PL / 森标 AOI 页面、组件与状态）
    │   ├── copy/         # 复制管理（复制面板、任务控制与状态）
    │   ├── history/      # 历史记录（面板与状态）
    │   ├── excel/        # Excel 解析（上传、解析、筛选、表格与统一会话 excelSessionStore）
    │   ├── update/       # 自动更新（设置分区、侧边栏标记、状态同步）
    │   └── settings/     # 应用设置（设置页与偏好状态）
    ├── components/       # 全局跨模块组件（kebab-case 目录 + 同名组件与 CSS Modules）
    │   ├── brand-mark/
    │   ├── confirm-modal/
    │   ├── field/
    │   ├── help-tip/
    │   ├── history-drawer/ # 扫描历史与 Excel 解析历史共用的右侧抽屉原语
    │   ├── page-shell/   # 统一页面滚动容器、页头 Portal 注入与全宽分割带
    │   ├── panel/
    │   ├── summary-hover-card/
    │   ├── topbar-action-button/
    │   ├── topbar-pill/
    │   └── tree-select/
    ├── hooks/            # 全局 UI 辅助 Hook（useToast）
    ├── lib/              # 外观/缩放/密度 Hook（appearance.ts）与 cn()（utils.ts）
    ├── utils/            # 全局通用工具函数（common.ts、error.ts、log.ts）
    └── public/img/       # 静态资源

tests/                    # Vitest 逻辑级回归测试（按功能域组织，见 ADR-0003）
├── stubs/electron.ts     # Node 环境轻量 Electron stub（vitest.config.ts alias）
├── helpers/              # 跨套件辅助函数（asPosix、自动清理临时目录 createTempDirFactory）
├── scanner/              # fsx/诊断、共享探测与 resolver、扫描任务/熔断/账本、范围与展示模型
├── copy/                 # 复制规划/重试、复制展示模型
├── excel/                # 表头识别、样本夹具、工序过滤与 ExcelJS 导出
├── settings/             # 配置契约/持久化内核、存储清理、网络前置守卫与错误隔离
├── discovery/            # 入口类别装配与图片扩展名
├── history/              # 历史记录 store
├── log/                  # 日志格式、运行时清理与 IPC 摘要
├── update/               # 自动更新状态机与错误文案
└── shared/               # 任务表、生命周期、树选择容量与 IPC 通道契约
```

构建产物输出到 `out/main`、`out/preload`、`out/renderer`；安装包、免安装 zip 与更新清单输出到 `release/`。

## 架构约定

- **文件系统隔离**：渲染层不做任何文件系统操作，全部经 `window.electronAPI` 走 IPC，由主进程使用 `node:fs` 执行。
- **配置单一真相**：配置（入口目录、机台列表、偏好）只有主进程一份，落盘在 `userData/settings.json`；渲染层只持有镜像。
- **全量结果留主进程与归档拆分**：扫描结果全量留在主进程，按 `taskId` 引用；渲染层只接收统计与前 200 条预览，复制时传 `taskId` 让主进程取全量，避免上万条路径在 IPC 上来回搬运。扫描历史与 Excel 解析历史共用 `src/main/utils/recordArchive.ts` 归档内核，采用不可变详情主体 + 轻量可变 `.summary.json` sidecar（详见 [ADR-0006](./adr/0006-immutable-history-payload-with-mutable-sidecar.md)）。
- **IPC 摘要与网络守卫收口**：`src/main/ipc/log-summary.ts` 直接绑定 `ElectronAPI` 编译期穷举；渲染层品类动作的网络前置校验统一收口在 `src/renderer/features/scan/networkGuardStore.ts` 的 `guardCategoryAction`（遵循 [ADR-0001](./adr/0001-network-precheck-guard.md)）。
- **模块格式**：主进程与 preload 打包为 CommonJS（`.cjs`），渲染层为 ESM；仓库本身是 `"type": "module"`。
- **路由模式**：使用 `HashRouter`（生产环境通过 `file://` 加载，history 路由会 404）。
- **路径别名**：渲染层配置 `@/*` → `src/renderer/*` 与 `@shared/*` → `src/shared/*`（`tsconfig.app.json` 与 `electron.vite.config.ts` 同步配置）；主进程与 preload 使用相对路径导入。
- **Excel 解析纯逻辑与样本夹具**：Excel 表头识别、筛选、预览派生（`deriveExcelPreview`）与工序块排布全部收拢在纯函数模块 `src/renderer/features/excel/pipeline.ts`，渲染层状态统一由 `src/renderer/features/excel/stores/excelSessionStore.ts` 维护；按「双行表头 → 标准单行表头 → 无名工序单行表头」顺序识别，`docs/samples/excel/` 存放三类真实样本文件，同时作为 Vitest 回归测试夹具。`.xlsx` 读取与带样式导出均由主进程 `src/main/services/excel/` 使用 `exceljs` 完成，渲染层不引入 Excel 依赖（详见 [ADR-0002](./adr/0002-exceljs-in-main-for-excel-io.md)）。
- **回归测试**：统一使用 Vitest + Electron alias stub 运行逻辑级回归测试（`pnpm verify`），详见 [ADR-0003](./adr/0003-vitest-with-electron-stub.md)。

## 并发与资源硬约束

- **并发闸门不可嵌套**：已占用名额的任务里不要再通过 `limiter(...)` 调用自己，并发降到 1 时会死锁。因此第 5 层采用「先并发读、再串行处理结果」两步走，机台层也不再包一层 limiter。
- **探测与收尾共用同一个闸门**：总并发不会叠加。探测阶段只拿目录名（几 MB），文件明细统一在 `collectDetails` 补读，避免几万张图的路径同时驻留内存。
- **失败率自适应降档**：每 20 次读取统计一次，不可达超过 25% 就降一档（下限 1），单次超时同步从 20 秒收紧到 8 秒。只降不升——反复试探只会让吃紧的机器更抖。

## UI 约定

- **组件库**：**Mantine v9**（`@mantine/core`、`@mantine/dates`、`@mantine/dropzone`、`@mantine/notifications`），根节点在 `src/renderer/app.tsx` 由 `MantineProvider` + `DatesProvider`（`zh-cn`，周一为每周首日）+ `Notifications` 包裹。
- **主题与明暗/密度/缩放**：
  - 全局主题定义在 `src/renderer/theme.ts`，使用 Mantine 默认色板与圆角，集中声明 `Modal`、`Tooltip`、`ScrollArea` 等高频组件默认 props。
  - 字体：拉丁使用 `@fontsource-variable/public-sans`，中文回退到系统字体（微软雅黑 / PingFang SC / Noto Sans CJK），不打包 CJK 字体。
  - 支持在设置页切换「明暗外观」（跟随系统 / 浅色 / 深色）、「界面密度」（通过 `:root[data-density='compact']` 调整间距变量）与「界面缩放」（`--app-zoom` 反向补偿顶带高度）。
- **样式组织**：全局令牌与工具类放在 `src/renderer/index.css`，组件和布局样式采用 CSS Modules（`*.module.css`）与组件同目录存放，kebab-case 命名；不引入 Tailwind 或其它组件库。
- **窗口顶带与布局**：
  - 窗口顶部 44 DIP 为一体化顶栏（`WINDOW_CHROME_HEIGHT = 44`，顶栏高度 `--app-topbar-height: calc(44px / var(--app-zoom))` 与右侧纯图标操作按钮 `TopbarActionButton` 36×32 DIP 按 `--app-zoom` 反向补偿以对齐原生窗口控制按钮，其余标题/BrandMark/中段胶囊 `TopbarPill` 跟随界面缩放），采用三段式网格布局（左 64px 槽位 `BrandMark` + 页面标题与状态徽标 / 中段相对窗口居中的 `TopbarPill` 胶囊触发器 / 右段 `TopbarActionButton` 纯图标操作 + 右列内置 Windows 原生控制按钮避让区）；`PageShell` 通过 `createPortal` 将 `title / help / badge / center / actions` 注入顶栏槽位。
  - 弹层遮罩（Modal / Drawer / 全屏 Dropzone）统一从顶栏下沿开始，打开期间通过 CSS `:has()` 锁定顶栏交互控件（纯 Drawer 时仅豁免当前处于展开态的 `drawerToggle` 抽屉切换按钮）。
  - 色层遵循「外壳沉底、内容浮起」：外壳（顶栏、侧边栏、底部与右侧外边距及主进程窗口启动底色）使用 `--app-shell-bg`（浅 `#f4f5f7` / 深 `dark-8 #1f1f1f`），`AppLayout` 常驻的右侧 4 圆角悬浮内容大卡使用 `--app-content-bg`（浅 `#ffffff` / 深 `dark-7 #242424`）。
  - 新增页面统一使用 `components/page-shell` 承载默认 `py="md" px="md"` 内边距、滚动区与全宽 `<PageSectionDivider />`；跨页切换时正文在滚动区外层裁剪视口由 React 19.3 非具名 `<ViewTransition enter="page-fade" exit="page-fade">` 接管，顶栏动态槽位使用轻量 CSS 淡入（`app-fade-enter`），明暗主题切换通过 `theme-switch` 过渡类型隔离。
- **图标与提示**：图标统一使用 `lucide-react`，全局轻提示通过 `@mantine/notifications`（封装在 `hooks/useToast.ts`），设置项说明统一放在名称旁的 `components/help-tip`。
- **品牌资源**：Windows 图标取 `build/icon.ico`（16–256 多尺寸）；标志源文件、配色版本（靛蓝 / 墨黑）与使用规范见 [`brand/brand-guidelines.md`](../brand/brand-guidelines.md)。
