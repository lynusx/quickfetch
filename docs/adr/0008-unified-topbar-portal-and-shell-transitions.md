# 0008 一体化顶栏采用 Portal 槽位注入、非具名正文过渡裁剪与 `:has()` 弹层互斥

早期布局在窗口顶部保留 40 DIP 空白拖拽带、下方再放 56px 页面标题栏，两层叠加既浪费垂直空间，也导致侧边栏顶部与右侧页头需要多处高度耦合。改为 44 DIP 一体化顶栏 + 4 圆角悬浮内容大卡后，面临三个跨所有页面的结构性问题：各业务页如何声明顶栏内容而不泄漏拖拽/互斥协议、跨页切换时顶栏与有/无底栏正文如何避免快照变形或滚动溢出、以及弹层遮罩从顶栏下沿开始时如何防止误点顶栏按钮。

我们决定采用三项配套机制：

1. **`TopbarSlotsContext` + `createPortal` 注入与顶栏原语收口（替代全局 Store 存 ReactNode 或在页面内重绘顶栏）**：`LayoutPage` 在 `AppShell.Header` 内固定三段式网格（左 `BrandMark` 64px 槽位 + 标题 / 中相对窗口居中的胶囊 / 右纯图标操作 + Windows 原生控制按钮避让区），并在 `AppShell.Main` 常驻承载 4 圆角悬浮内容大卡外框（`.surface`）；`PageShell` 将 `title / help / badge / center / actions` 直接 `createPortal` 进对应槽位，中段胶囊与右侧操作统一由 `TopbarPill`、`TopbarActionButton` 内聚 `no-drag`、截断全文提示与 Mantine 原生 `data-disabled` 无障碍禁用语义。这样各页的顶栏交互仍与页面状态、局部 hooks（如历史 Drawer 开关）保持在同一 React 子树内，无需跨模块状态提升。
2. **过渡拆分：正文外层裁剪视口使用非具名 `<ViewTransition enter="page-fade" exit="page-fade">`，顶栏动态槽位改用 CSS `app-fade-enter`**：顶栏不同页面的标题与胶囊宽度差异大，若走共享元素快照会出现水平拉伸；正文若将具名 `<ViewTransition>` 放在 `<ScrollArea>` 内部，浏览器 top-layer 快照在长页面向下滚动后切页时会越过 44 DIP 顶栏，且在有/无吸底复制栏（`footer`）的页面间切换时具名共享快照会被纵向拉伸。因此将悬浮大卡 `.surface` 留在布局层常驻静止，`PageShell` 在 `<ScrollArea>` 外层的 `overflow: hidden` 视口容器上使用非具名 `<ViewTransition enter="page-fade" exit="page-fade" default="none">`（配合 `::view-transition { pointer-events: none; }` 保证过渡期间侧边栏连续可点），`footer` 独立于过渡视口之外，兼顾跨页平滑感与几何零变形。
3. **弹层期间通过 CSS `body:has()` 锁定顶栏交互**：为保持无边框窗口顶栏在弹层打开时始终干净、可拖拽且不遮挡右上角系统控制按钮，Modal / Drawer / 全屏 Dropzone 遮罩统一从 `--app-topbar-height` 下沿开始；相应地，在 `index.css` 用 `body:has(.mantine-Modal-content, .mantine-Drawer-content) .app-topbar-actions { pointer-events: none; }` 统一拦截顶栏鼠标操作，并在纯 Drawer（无 Modal 叠盖）时仅豁免 `TopbarActionButton` `drawerToggle` 输出的 `[data-topbar-drawer-toggle='true'][aria-pressed='true']` 当前展开抽屉按钮用于再次点击关闭抽屉。此方案零 JS 状态耦合；`Ctrl+B` 快捷键刻意不做额外拦截。
