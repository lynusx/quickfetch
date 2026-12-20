// 渲染层与主进程之间的 IPC 契约。
// 主进程（src/main）与 preload 均直接引用本文件，保证两端类型一致。

export interface DirectoryInfo {
  path: string
  name: string
}

/**
 * 厂区标签。
 *
 * 以前是 'east' | 'west' 两个枚举，由机台目录名首字母派生。力禧特的机台
 * 叫 7A、LX2，前缀既没有 A 也没有 B，厂区只能来自入口目录下的文件夹名，
 * 而且以后可能多出「三区」。所以改成字符串标签，界面按机台列表去重后动态渲染。
 */
export type Plant = string

export const PLANT_LABEL: Record<string, string> = {
  east: '东区',
  west: '西区',
}

/** 老配置里的 east / west 统一换成中文，其余标签原样保留 */
export const plantLabel = (plant: Plant): string => PLANT_LABEL[plant] ?? plant

/**
 * EL 机台目录名首字母决定厂区：A 为东区、B 为西区。
 *
 * 主进程识别机台与渲染层限制「一次只扫一个厂区」必须用同一条规则，
 * 放在共享层避免两边各写一份后慢慢漂移。
 */
export const elPlantOf = (name: string): Plant | null => {
  const head = name[0]?.toUpperCase()

  if (head === 'A') return 'east'
  if (head === 'B') return 'west'

  return null
}

export interface MachineInfo {
  /** DC 下的机台目录名，如 A03-B、A-LXJC-01 */
  name: string
  plant: Plant
}

/**
 * 扫描类别：一类图片来源对应一套完全不同的取数逻辑。
 *
 * - el：单一根目录 + 固定工序层 EL，机台是根目录下的子目录
 * - lxt：每台机器一个 IP，入口是一堆 .lnk 快捷方式，第二层是 el / SaveImages
 * - pl：同样每台机器一个 IP、同样从 .lnk 取地址，但第二层是「机台标识」目录
 *   （名字不固定，按线别名探测），再往下多出机台名与 Fail/等级两层
 * - aoi：同样每台机器一个 IP、同样从 .lnk 取地址，第二层按图片类型二选一
 *   （SaveImages 整张扫描图 / SaveSmallImages 局部裁图），再往下是日期 →
 *   班次目录（8.5/20.5）→ 类型，没有时段与等级层
 */
export type ScanCategory = 'el' | 'lxt' | 'pl' | 'aoi'

/** 力禧特第二层的两个候选共享名；探测时两个都会验证，不再按顺序取第一个 */
export const LXT_SHARES = ['el', 'SaveImages'] as const

export type LxtShare = (typeof LXT_SHARES)[number]

/**
 * 第二层目录的探测状态，力禧特与利珀共用这套语义。
 *
 * - null：还没探过（新加的机台、或探测时没连上网）→ 下次扫描会再探
 * - ''：探过了，这台机器上 el 与 SaveImages（利珀是标识目录）都没有 → 不再瞎探
 * - 具体名字：探到了，直接用
 *
 * 三态分开的意义：以前 null 既表示"没探过"又表示"探不到"，
 * 结果每次扫描都重探一遍 46 台，探不到的还是探不到，白等几分钟。
 * 空串落盘就是「已经给过结论了」的标记。
 */
export type ShareState<T extends string = string> = T | '' | null

/**
 * 森标 AOI 的图片类型：第二层目录由它决定，不需要逐台探测。
 *
 * - whole：SaveImages，整张扫描图，`.bmp`，单张几十 MB
 * - partial：SaveSmallImages，异常区域的局部裁图，`.jpg`，单张几 KB
 *
 * 两个目录是同级、子结构完全一致；选哪个就得扫哪一份，所以它属于扫描参数，
 * 要跟着结果一起落盘与回填，不能只在界面里记着。
 */
export type AoiImageKind = 'whole' | 'partial'

export const AOI_IMAGE_DIRS: Record<AoiImageKind, string> = {
  whole: 'SaveImages',
  partial: 'SaveSmallImages',
}

/** 森标 AOI 图片类型的界面展示名（与 GLOSSARY.md 对齐） */
export const AOI_IMAGE_KIND_LABEL: Record<AoiImageKind, string> = {
  whole: '整体',
  partial: '局部',
}

/** 老历史记录没有这个字段，一律按整张扫描图处理 */
export const DEFAULT_AOI_IMAGE_KIND: AoiImageKind = 'whole'

/**
 * 森标 AOI 机台的检测面：机台名以「正检」「背检」结尾（如 1A正检）。
 *
 * 只是列表筛选，不进路径，也不进扫描参数；判定只写在这里一处。
 */
export type AoiSide = 'all' | 'front' | 'back'

export const aoiSideOfName = (name: string): AoiSide | null => {
  if (name.includes('正检')) return 'front'
  if (name.includes('背检')) return 'back'

  return null
}

/** 森标 AOI 班次目录映射；参数与历史里仍保存「白班/夜班」 */
export const AOI_SHIFT_DIRS: Record<'白班' | '夜班', string> = {
  白班: '8.5',
  夜班: '20.5',
}

/** 利珀路径里两段固定目录名，写死在协议里，只有拼路径的地方用得到 */
export const PL_FIXED = { matting: 'Matting', fail: 'Fail' } as const

/** 利珀的缺陷等级，全部可选 */
export const PL_LEVELS = ['A', 'B', 'C'] as const

/** 偏好里能调数值的四项，用来标注「被环境变量接管」 */
export type PreferenceKey =
  'scanConcurrency' | 'scanBatchSize' | 'copyConcurrency' | 'copyBatchSize'

/** 环境变量名 → 偏好字段，主进程解析与界面提示共用一份 */
export const PREFERENCE_ENV: Record<PreferenceKey, string> = {
  scanConcurrency: 'QUICKFETCH_READ_CONCURRENCY',
  scanBatchSize: 'QUICKFETCH_MACHINE_BATCH',
  copyConcurrency: 'QUICKFETCH_COPY_CONCURRENCY',
  copyBatchSize: 'QUICKFETCH_COPY_BATCH',
}

/**
 * 持久化配置。根目录只存原始 UNC 路径（\\10.108.164.2\qj-dc-el\DC），
 * 不存映射盘符：盘符在别的机器上可能指向别处甚至不存在。
 */
export interface AppSettings {
  version: 2
  /** 历史扫描记录的保留条数，默认 100 */
  historyLimit: number
  /** Excel 解析历史记录的保留条数，默认 100 */
  excelHistoryLimit: number
  /** 设置页里的复制、Excel 与性能偏好 */
  preferences: AppPreferences
  /**
   * 四类扫描共用的配置形状，类型作为键。
   *
   * 每类都有入口、识别出的机台、跳过的快捷方式、上次识别时间与可选不良清单；
   * 机台本身按类别各有字段（EL 只有目录名，其余是 .lnk 解析出的主机与共享缓存）。
   */
  categories: {
    el: CategoryConfig<MachineInfo>
    lxt: CategoryConfig<LxtMachine>
    pl: CategoryConfig<PlMachine>
    aoi: CategoryConfig<AoiMachine>
  }
  /**
   * 被环境变量接管的偏好项。
   *
   * 现场临时用 QUICKFETCH_* 压降时，设置页里改这几项不会有实际效果，
   * 与其让用户猜「是不是没保存上」，不如直接标出来。运行期计算，不落盘。
   */
  envOverrides: PreferenceKey[]
}

/** 单类扫描的落盘配置；EL 与入口类共用这一个形状 */
export interface CategoryConfig<M> {
  /** 入口根目录：EL 是 DC 根，其余是 .lnk 入口目录 */
  entryRoot: string | null
  machines: M[]
  /** 最近一次识别时被跳过的快捷方式，供界面展示；EL 恒为空 */
  skipped: SkippedLink[]
  /** 最近一次识别时间，ISO 字符串；只做时间戳，没有过期行为 */
  updatedAt: string | null
  /** 可选不良类型清单；只影响筛选面板，扫描参数仍随 IPC 传递 */
  typeCatalog: string[]
  /**
   * 类型分组映射：类型名 → 分组名（如 `{ NG_脏污_B: '脏污' }`）。
   * 未出现在映射中的类型视为单独分组；仅用于编辑与筛选树展示，不影响扫描与复制。
   */
  typeGroups: Record<string, string>
}

/** 力禧特的一台机台：入口里的一个 .lnk 解析出来的结果 */
export interface LxtMachine {
  /** 厂区标签，取自入口目录下的子文件夹名，如 东区 */
  plant: Plant
  /** .lnk 文件名（去扩展名），如 7A、LX2 */
  name: string
  /** 复合键「厂区/机台」，东西区都有 LX2，必须带厂区才唯一 */
  key: string
  /** .lnk 解析出的目标，形如 \\10.108.8.220 */
  host: string
  /**
   * 该机台实际使用的共享名，三态：
   * - null：尚未探测 → 首次扫描会探一次并落盘
   * - ''：探过了，el 与 SaveImages 都没有 → 不再重复探
   * - 'el' / 'SaveImages'：探到了，直接用
   *
   * 不要把它当成「null 就默认 SaveImages」。
   */
  share: ShareState<LxtShare>
  /**
   * 入口里已找不到这个 .lnk。
   * 不直接删除，是因为历史记录和复制分组还引用着它。
   */
  stale: boolean
}

/** 被跳过的 .lnk：解析失败，或者目标根本不是网络路径 */
export interface SkippedLink {
  /** 所在厂区文件夹 */
  plant: Plant
  file: string
  reason: string
}

export type LxtSettings = CategoryConfig<LxtMachine>

/** 识别入口后回给界面的结果，顺带带上完整配置 */
export interface EntrySetupResult {
  settings: AppSettings
  /** 新增的机台数 */
  added: number
  /** 入口里已消失、被标记为 stale 的机台数 */
  removed: number
  /** 目标地址变化、share 缓存被清掉的机台数 */
  relocated: number
}

/**
 * 利珀的一台机台：入口里的一个 .lnk 解析出来的结果。
 *
 * 与力禧特的差别只在第二层的含义：力禧特是固定的 el / SaveImages 二选一，
 * 利珀是「机台标识」目录，名字不固定（pl-6a、东区pl-10b、pl-03c），
 * 只能拿线别名去探测，探到之后缓存进配置。
 */
export interface PlMachine {
  /** 厂区标签，取自入口目录下的子文件夹名，如 东区 */
  plant: Plant
  /** .lnk 文件名（去扩展名），如 6B、LX2 */
  name: string
  /** 复合键「厂区/机台」；东西区都有同名线别，必须带厂区才唯一 */
  key: string
  /** .lnk 解析出的目标，形如 \\10.108.9.153 */
  host: string
  /**
   * 该机台实际使用的标识目录名，三态同力禧特：
   * null 未探测、'' 探过但没有、其余为目录名。
   */
  share: ShareState
  /** 入口里已找不到这个 .lnk；不删除是因为历史记录与复制分组还引用着它 */
  stale: boolean
}

export type PlSettings = CategoryConfig<PlMachine>

/** 森标 AOI 的一台机台：入口里的一个 .lnk 解析出来的结果 */
export interface AoiMachine {
  /** 厂区标签，取自入口目录下的子文件夹名，如 东区 */
  plant: Plant
  /** .lnk 文件名（去扩展名），如 1A正检、1A背检 */
  name: string
  /** 复合键「厂区/机台」；东西区都有同名线别，必须带厂区才唯一 */
  key: string
  /** .lnk 解析出的目标，形如 \\10.108.230.116 */
  host: string
  /**
   * 森标 AOI 的第二层由图片类型决定（见 AoiImageKind），没有探测缓存。
   * 保留该字段只是为了复用入口识别/合并逻辑，恒为 null。
   */
  share: null
  /** 入口里已找不到这个 .lnk；不删除是因为历史记录与复制分组还引用着它 */
  stale: boolean
}

export type AoiSettings = CategoryConfig<AoiMachine>

export interface ScanTaskParams {
  /** 选中的机台目录名，允许多选 */
  machines: string[]
  /**
   * 扫描类别。老历史记录没有这个字段，读出来时按 el 补齐。
   * 界面拿到省略值时按 el 处理，主进程建任务时总是显式传。
   */
  category?: ScanCategory
  /** YYYYMMDD，当前仅支持单日 */
  date: string
  shift: '白班' | '夜班'
  /** 时段，个位数不补零，如 '8'、'19'；森标 AOI 没有时段层，传空数组 */
  slots: string[]
  /** 不良类型目录名，如 NG_脏污_B、色差 */
  types: string[]
  /**
   * 缺陷等级，仅利珀使用（路径里的 A/B/C 层）。
   * 其余类别的路径没有这一层，留空即可。
   */
  levels?: string[]
  /**
   * 图片类型，仅森标 AOI 使用：决定第二层读 SaveImages 还是 SaveSmallImages。
   * 省略时按整张扫描图处理（老历史记录没有这个字段）。
   */
  aoiImageKind?: AoiImageKind
}

export interface ScannedImage {
  /**
   * 结果路径，统一使用 / 分隔（用于 source.txt 与日志）。
   *
   * - EL：相对 DC 根目录，形如 A03-B/EL/20261030/白班/8/NG_脏污_B/x.jpg
   * - 力禧特：每台机器一个 IP，没有共同根，所以按「厂区/机台/日期/…」
   *   拼成展示路径
   * - 利珀：同理按「厂区/机台/日期/机台名/班次/时段/等级/类型」拼
   * - 森标 AOI：按「厂区/机台/日期/8.5|20.5/类型」拼
   */
  path: string
  /** 真实绝对路径，仅用于主进程复制，不展示 */
  absolutePath: string
  name: string
  /** 小写文件后缀（如 .jpg / .bmp）；老历史记录无此字段 */
  ext?: string
  /** 文件大小（字节，来自扫描阶段 fs.stat）；老历史或 stat 失败时省略 */
  size?: number
  /** 文件修改时间（毫秒时间戳，来自 fs.stat）；老历史无此字段 */
  mtimeMs?: number
  /**
   * 机台标识，与 ScanBranch.machine 完全一致。
   *
   * 复制时要按机台筛选/分组，而 path 的第 0 段对力禧特、利珀、森标 AOI
   * 来说是厂区，直接从 path 里切会切错；老历史记录没有这个字段，读出来时
   * 回落到第 0 段。
   */
  machine?: string
}

/** 单个机台分支的执行结果，界面诊断面板的数据来源 */
export interface ScanBranch {
  /** 机台标识。EL 是机台目录名；力禧特、利珀、森标 AOI 是「厂区/机台」复合键 */
  machine: string
  status: 'scanning' | 'hit' | 'empty' | 'missing' | 'unreachable' | 'skipped'
  /**
   * empty 的具体原因：
   * - types-missing：所选类型一个都不存在（探测阶段就能定性）
   * - no-images：类型目录找到了，但逐目录读下来没有图片
   *
   * 新记录写这里；旧历史没有该字段时由渲染层按 brokenAt 兼容。
   */
  emptyReason?: 'types-missing' | 'no-images'
  /** 断链发生在哪一层，用于精确提示 */
  brokenAt?:
    | 'EL'
    | '共享名'
    | '机台标识'
    | '日期'
    | '机台名'
    | '班次'
    | '时段'
    | '等级'
    | '类型'
    /** @deprecated 旧记录用它表示「目录在但没图」，新记录改读 emptyReason */
    | '未命中'
  /**
   * 不可达的具体原因。仅 unreachable 时有值，界面按它给出不同提示：
   * - network：网络不通（没连 JA-PDA）
   * - auth：读不了，多半是没认证（Windows 只给 UNKNOWN，只能给方向）
   * - denied：明确的权限拒绝
   * - share：主机通了但没有可用的共享名 / 标识目录
   */
  unreachableReason?: 'network' | 'share' | 'denied' | 'auth'
  /** 实际读到图片的类型目录数 */
  matchedDirs: number
  images: number
  /** 该机台命中图片的总字节数（由扫描阶段 stat 汇总）；老历史记录无此字段 */
  bytes?: number
  /** 该机台从开始探测到收图结束的耗时（毫秒）；老历史记录无此字段 */
  elapsedMs?: number
  /** 该班次目录下真实存在的时段，与勾选值取交集后才是扫描目标；森标 AOI 无此时段层 */
  availableSlots?: string[]
  /** 该时段目录下真实存在的类型，用于提示「选了但目录里没有」；森标 AOI 即班次目录下的类型 */
  availableTypes?: string[]
  /**
   * 断链时缺失的那一层目录名，用于短文案「20261103 目录不存在」。
   * 旧历史没有该字段，界面按 brokenAt/params 回退。
   */
  missingName?: string
  message?: string
  /**
   * 原始错误码 / 系统报错原文。
   * message 是给人看的话，这里留着给现场排查（界面上折叠显示）。
   */
  detail?: string
}

export type ScanTaskStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'canceled'
  | 'failed'
  /**
   * 程序退出时任务还没跑完，主进程在退出前把当前结果抢救下来。
   *
   * 与 canceled 区分开：那个是用户主动点的「取消」，这个是「被关掉了」。
   * 只出现在历史记录里，运行中的任务不会进入这个状态。
   */
  | 'interrupted'

/**
 * 「正常跑完」的三种终态。
 *
 * 与下面的 isFinalScanStatus 分开：interrupted 是「中途被关掉」，
 * 历史落盘资格、能不能续扫都按它区分，不能混为一谈。
 */
const SETTLED_SCAN_STATUSES: ReadonlySet<string> = new Set([
  'completed',
  'canceled',
  'failed',
])

/** 不再变化的状态：正常终态 + 被关掉时的抢救快照 */
const FINAL_SCAN_STATUSES: ReadonlySet<string> = new Set([
  ...SETTLED_SCAN_STATUSES,
  'interrupted',
])

const FINAL_COPY_STATUSES: ReadonlySet<string> = new Set([
  'completed',
  'canceled',
  'failed',
])

/**
 * 允许再次复制的扫描终态。
 *
 * interrupted 是程序退出时抢救下来的快照，已经扫到的图片仍然有效，
 * 现场需要能把这些结果复制走；failed 只保留查看，不参与复制。
 */
const COPYABLE_SCAN_STATUSES: ReadonlySet<string> = new Set([
  'completed',
  'canceled',
  'interrupted',
])

/** 任务正常结束（completed / canceled / failed），不含 interrupted */
export const isSettledScanStatus = (status: ScanTaskStatus): boolean =>
  SETTLED_SCAN_STATUSES.has(status)

/** 任务不会再变化：正常终态 + interrupted */
export const isFinalScanStatus = (status: ScanTaskStatus): boolean =>
  FINAL_SCAN_STATUSES.has(status)

/** 扫描结果是否允许再次复制：completed / canceled / interrupted */
export const canCopyScanStatus = (status: ScanTaskStatus): boolean =>
  COPYABLE_SCAN_STATUSES.has(status)

/** 复制只有三种终态，复制任务不会被「抢救落盘」 */
export const isFinalCopyStatus = (status: CopyStatus): boolean =>
  FINAL_COPY_STATUSES.has(status)

export type ScanPhase = 'probe' | 'collect' | 'done'

export interface ScanTaskProgress {
  phase: ScanPhase
  /** 0-100，由主进程计算，渲染层直接展示 */
  percent: number
  /** 实际发起过读取的目录数 */
  dirsScanned: number
  /** 读到图片的目录数 */
  dirsHit: number
  /** 因父级缺失而未探测的目录数 */
  dirsSkipped: number
  /** 不可达目录数 */
  dirsUnreachable: number
  images: number
  currentPath: string
  /**
   * 已探测但尚未读取文件明细的目录数。
   * 分批的意义就在这里：探测跑完整棵树很便宜，逐目录读文件明细才占内存，
   * 这个值大于 0 说明还有尾巴没扫干净。
   */
  detailsPending: number
  /** 当前生效的并发数，现场机器吃紧时会自动下调 */
  concurrency: number
  /** 当前批次序号，从 1 开始；batchTotal 为总批次 */
  batchIndex: number
  batchTotal: number
  /** 需要逐目录读文件明细的总数，收尾阶段才有值 */
  detailTotal: number
  /** 已读完备的明细目录数 */
  detailDone: number
  /**
   * 还没下结论的机台数（既没探测完、也没因断链被跳过）。
   *
   * 明细读完但机台还在跑时，界面能据此说清"在等哪些机台"，
   * 而不是一个停在 70% 的进度条 —— 现场分不清那是卡住还是快好了。
   */
  machinesPending: number
  /** 预计剩余毫秒，样本不足时为 null */
  etaMs: number | null
}

/**
 * 任务快照。图片全量保留在主进程，这里只带统计与前 N 条预览，
 * 避免几万条对象走 IPC 序列化把渲染进程卡死。
 */
export interface ScanTask {
  id: string
  status: ScanTaskStatus
  params: ScanTaskParams
  progress: ScanTaskProgress
  branches: ScanBranch[]
  /** 暂停原因：用户主动暂停，或网络中断触发 */
  pauseReason: 'user' | 'network' | null
  error: string | null
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
  totalImages: number
  preview: ScannedImage[]
  elapsedMs: number
}

/** 复制结果的分组方式：决定目标目录下的子文件夹层级 */
export type CopyLayout = 'flat' | 'machine' | 'type' | 'machine-type'

export const COPY_LAYOUT_LABEL: Record<CopyLayout, string> = {
  flat: '完全平铺',
  machine: '按机台分组',
  type: '按不良类型分组',
  'machine-type': '按机台+不良类型分组',
}

export type CopyStatus =
  'pending' | 'running' | 'paused' | 'completed' | 'canceled' | 'failed'

/**
 * 目标目录已有同名文件时的策略。
 * skip 是默认：只跳过「目标里已经有同名的那一张」，同组其余照常复制 ——
 * 早些时候是整组跳过，9 张 img.jpg 遇到 1 张已存在就丢 8 张。
 *
 * rename 让目标占着的名字自动编号让开，img.jpg → img1.jpg，
 * 同名的这一组一张不少全部落盘。
 * overwrite 会顶掉目标文件。
 */
export type CopyConflictPolicy = 'rename' | 'skip' | 'overwrite'

export const COPY_CONFLICT_LABEL: Record<CopyConflictPolicy, string> = {
  rename: '重命名',
  skip: '跳过已存在',
  overwrite: '覆盖已存在',
}

/** 界面明暗模式：跟随系统、浅色、深色 */
export const THEME_APPEARANCES = ['system', 'light', 'dark'] as const

export type ThemeAppearance = (typeof THEME_APPEARANCES)[number]

export const THEME_APPEARANCE_LABEL: Record<ThemeAppearance, string> = {
  system: '跟随系统',
  light: '浅色',
  dark: '深色',
}

/** 界面密度：紧凑收紧间距，舒适保持默认留白 */
export const UI_DENSITIES = ['compact', 'comfortable'] as const

export type UiDensity = (typeof UI_DENSITIES)[number]

export const UI_DENSITY_LABEL: Record<UiDensity, string> = {
  compact: '紧凑',
  comfortable: '舒适',
}

/** 界面缩放百分比档位 */
export const UI_SCALES = [90, 100, 110, 125] as const

export type UiScale = (typeof UI_SCALES)[number]

/**
 * 设置页可调的偏好，随 settings.json 一起持久化。
 *
 * 这些项以前散在三处：复制面板的 store（重启就丢）、主进程的常量、
 * 环境变量。集中到这里之后，界面只认这份值，环境变量仍可临时覆盖。
 * EL / 力禧特 / 利珀 / 森标 AOI 共用同一套档位。
 */
/** 性能档位：把扫描并发、机台分批与复制并发打包为三档预设 */
export const PERFORMANCE_PROFILES = ['low', 'standard', 'high'] as const

export type PerformanceProfile = (typeof PERFORMANCE_PROFILES)[number]

export const PERFORMANCE_PROFILE_LABEL: Record<PerformanceProfile, string> = {
  low: '低负载',
  standard: '标准',
  high: '高速',
}

/** 各性能档位对应的底层资源参数 */
export const PERFORMANCE_PROFILE_VALUES: Record<
  PerformanceProfile,
  {
    scanConcurrency: number
    scanBatchSize: number
    copyConcurrency: number
  }
> = {
  low: { scanConcurrency: 2, scanBatchSize: 1, copyConcurrency: 3 },
  standard: { scanConcurrency: 4, scanBatchSize: 2, copyConcurrency: 6 },
  high: { scanConcurrency: 6, scanBatchSize: 3, copyConcurrency: 10 },
}

/** Excel 解析结果排列方向：垂直（列优先）/ 水平（行优先） */
export const EXCEL_LAYOUT_DIRECTIONS = ['vertical', 'horizontal'] as const

export type ExcelLayoutDirection = (typeof EXCEL_LAYOUT_DIRECTIONS)[number]

export const EXCEL_LAYOUT_DIRECTION_LABEL: Record<
  ExcelLayoutDirection,
  string
> = {
  vertical: '垂直',
  horizontal: '水平',
}

export const DEFAULT_EXCEL_VERTICAL_GROUP_SIZE = 3
export const DEFAULT_EXCEL_HORIZONTAL_GROUP_SIZE = 4

export const EXCEL_LAYOUT_GROUP_SIZE_RANGE = {
  min: 1,
  max: 20,
  step: 1,
} as const

export const SIDEBAR_WIDTH_RANGE = {
  min: 220,
  max: 280,
  default: 220,
} as const

export interface AppPreferences {
  /** 界面明暗主题 */
  appearance: ThemeAppearance
  /** 界面间距密度 */
  density: UiDensity
  /** 界面缩放百分比 */
  scale: UiScale
  /** 复制到本地时按什么层级建子目录 */
  copyLayout: CopyLayout
  /** 目标已有同名文件时怎么处理 */
  copyConflict: CopyConflictPolicy
  /** Excel 解析结果排列方向 */
  excelLayoutDirection: ExcelLayoutDirection
  /** Excel 解析结果每组数量（垂直：行数；水平：列数） */
  excelLayoutGroupSize: number
  /** 性能档位：统一决定同时读取目录、每批扫描机台与同时复制文件 */
  performanceProfile: PerformanceProfile
  /** 每批复制的文件数（同时也是单批复制的并发上限） */
  copyBatchSize: number
  /**
   * 是否写全量调试日志。
   *
   * 日志只落在本机 userData/logs，按天分文件保留 7 天；默认关闭。
   * 开启后立即生效，不必重启，也不必等新任务。
   */
  debugLogEnabled: boolean
  /** 启动后是否自动检查更新；关闭后只能手动检查，默认开启 */
  updateAutoCheckEnabled: boolean
  /** 侧边栏是否折叠为图标态 */
  sidebarCollapsed: boolean
  /** 侧边栏展开时的记忆宽度（px） */
  sidebarWidth: number
  /** 各扫描类别上次勾选的不良类型清单 */
  scanSelectedTypes: Partial<Record<ScanCategory, string[]>>
}

/**
 * 默认档位按现场 8G 内存电脑设定：「标准」档对应 4 路目录读取、每批 2 台机台、
 * 6 路复制并发，网络盘吃紧时再靠失败率自适应降档兜底；每批复制默认 5 张，
 * 兼顾暂停响应与共享盘稳定性。
 */
export const DEFAULT_PREFERENCES: AppPreferences = {
  appearance: 'system',
  density: 'comfortable',
  scale: 100,
  copyLayout: 'flat',
  copyConflict: 'skip',
  excelLayoutDirection: 'vertical',
  excelLayoutGroupSize: DEFAULT_EXCEL_VERTICAL_GROUP_SIZE,
  performanceProfile: 'standard',
  copyBatchSize: 5,
  debugLogEnabled: false,
  updateAutoCheckEnabled: true,
  sidebarCollapsed: false,
  sidebarWidth: SIDEBAR_WIDTH_RANGE.default,
  scanSelectedTypes: {},
}

/**
 * 数值偏好的可调范围。主进程按它 clamp，设置页按它画滑杆，
 * 两边共用一份，不会出现「界面允许 50、主进程悄悄压回 20」。
 */
export const PREFERENCE_RANGE = {
  copyBatchSize: { min: 5, max: 20, step: 1 },
} as const

/**
 * 安装方式。
 *
 * installed：NSIS 安装版，支持 electron-updater 自动下载与安装。
 * portable：zip 解压版，现场禁止安装外部应用时使用，只能提示手动替换。
 */
export type InstallMode = 'installed' | 'portable'

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error'
  | 'disabled'

/** 免安装版手动替换时打开的下载页面；界面不自行拼接 GitHub 地址 */
export const UPDATE_RELEASE_PAGE_URL =
  'https://github.com/lynusx/quickfetch/releases/latest'

/**
 * 自动更新状态。主进程维护唯一实例，渲染层通过 update:state 订阅。
 *
 * 不落盘：每次启动重新检查；lastCheckedAt 只用于设置页展示。
 */
export interface UpdateState {
  phase: UpdatePhase
  installMode: InstallMode
  currentVersion: string
  availableVersion: string | null
  releaseDate: string | null
  /** 0–100 */
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
  lastCheckedAt: number | null
  /** 上一次检查是否由用户手动触发；自动检查失败不弹 toast */
  lastCheckManual: boolean
  /** 当前下载是否为启动自动触发的静默下载（静默期间侧边栏不展示进度条） */
  silentDownload: boolean
  message: string | null
  error: string | null
  /** 运行中的扫描/复制任务会阻止安装 */
  blockedByTasks: boolean
  blockedReason: string | null
  canInstall: boolean
}

/** 日志级别（fatal 与 error 始终落盘，warn / info / debug 受调试日志开关控制） */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal'

export interface LogInfo {
  /** 日志目录绝对路径，如 C:\Users\x\AppData\Roaming\QuickFetch\logs */
  dir: string
  /** 今天的日志文件绝对路径 */
  todayFile: string
  enabled: boolean
  /** 固定 7，设置页用来展示保留天数 */
  retentionDays: number
}

/** 渲染层通过 log:renderer 单向发送的未捕获错误 */
export interface RendererLogEntry {
  level: LogLevel
  scope: string
  event: string
  meta?: Record<string, unknown>
}

export type StorageCleanupMode = 'cache' | 'all'

export interface StorageUsage {
  /** 可安全清理的缓存体积（字节）：Chromium 缓存、更新包缓存、残留临时文件 */
  cacheBytes: number
  /** 应用全部持久化数据体积（字节）：含设置、历史、日志与全部 Chromium 数据 */
  allDataBytes: number
}

export interface StorageCleanupResult {
  ok: boolean
  blockedReason?: string
}

export interface CopyTaskParams {
  /** 显式勾选的机台目录名；为空表示一台都不复制 */
  machines: string[]
  layout: CopyLayout
  /** 重名策略，缺省为 skip */
  conflict: CopyConflictPolicy
}

/** 单张图片的复制失败信息，用于重试与结果展示 */
export interface CopyFailure {
  /** 相对路径，展示用 */
  path: string
  /** 源文件绝对路径 */
  from: string
  /** 目标绝对路径 */
  to: string
  reason: string
  /**
   * 失败项所属的分组子目录（相对目标目录）。
   *
   * 重试时直接沿用它，不再从 to 反推：to 是绝对路径，直接切段会把
   * 盘符/目标目录一起当成子目录，Windows 上拼出非法路径，其他平台
   * 则建出嵌套的垃圾目录。
   */
  folder?: string[]
}

export interface CopyProgress {
  status: CopyStatus
  copied: number
  /**
   * 本轮参与判定的图片总数：包含「目标已存在」「源内重名跳过」的项，
   * 所以完成时 `copied + failed + skipped + alreadyExists === total`。
   */
  total: number
  /** 本轮真正要写盘的文件数（不含跳过项） */
  copyTotal: number
  failed: number
  /** 当前批次，从 1 开始 */
  batchIndex: number
  batchTotal: number
  /** 目标目录 */
  targetDir: string
  layout: CopyLayout
  /** 自动改名的数量（目标目录已有同名文件） */
  renamed: number
  /**
   * 因目标目录已有同名文件而被跳过的张数（仅 skip 策略会产生）。
   * 这是正常结果：文件本来就在那儿，不是错误。
   */
  alreadyExists: number
  /** 因源目录内部重名、当前策略又选跳过而放弃的张数 */
  skipped: number
  /** 重名策略 */
  conflict: CopyConflictPolicy
  /** 已知 size 的待写盘字节数；stat 全部失败时为 0 */
  totalBytes: number
  /** 已成功写盘的字节数 */
  copiedBytes: number
  /** 失败文件对应的字节数（已知 size 的部分） */
  failedBytes: number
  /**
   * 运行中的实时吞吐（字节/秒），按最近 5 秒滑动窗口计算；
   * 非运行态为 0，终态平均速度由渲染层按已复制字节/用时推算。
   */
  bytesPerSecond: number
  /** 拿不到 size 的待写盘文件数；大于 0 时 ETA 回退到按张数估算 */
  sizeUnknown: number
  /** 正在复制的文件，展示用 */
  currentPath: string
  startedAt: number | null
  finishedAt: number | null
  /** 累计暂停时长；预计完成时刻 = startedAt + elapsedMs + pausedMs + etaMs */
  pausedMs: number
  elapsedMs: number
  /** 预计剩余毫秒，样本不足时为 null */
  etaMs: number | null
}

export interface CopyTask {
  id: string
  /** 关联的扫描任务 id，历史任务也有 */
  scanTaskId: string
  /** 来源扫描的类别；复制快照按它隔离到对应页面 */
  category: ScanCategory
  status: CopyStatus
  /** 暂停原因：用户主动暂停，或网络中断触发（旧快照缺省为 null） */
  pauseReason?: 'user' | 'network' | null
  progress: CopyProgress
  error: string | null
  /** 失败明细，重试时按 from/to 原样再来一次 */
  failures: CopyFailure[]
  /** 生成的 source.txt 路径，完成后才有 */
  manifestPath: string | null
}

/** 复制前的预检查结果，用于在界面提示「会复制多少张、建几个子目录」 */
export interface CopyPlanPreview {
  /** 参与复制的机台 */
  machines: string[]
  total: number
  /** 按机台统计的图片数 */
  perMachine: { machine: string; images: number }[]
  /** 将要创建的子目录（相对目标目录），完全平铺时为空 */
  folders: string[]
  /**
   * 会被改名 / 跳过 / 覆盖的张数，按当前重名策略预演。
   * 让用户在选目录前就知道「这次会不会动到已有文件」。
   */
  conflicts: number
  /** 选中文件的总字节数；stat 失败的项不计入 */
  totalBytes: number
  /** 拿不到 size 的选中文件数；与 totalBytes 一起决定能否显示体积 */
  sizeUnknown: number
}

/**
 * 历史任务列表项。
 *
 * 只带摘要，不带 branches 与 preview —— 历史记录是每次启动都要读一遍的，
 * 二十个任务的机台列表加起来会有几百条对象，页面没展开时不需要。
 */
export interface ScanHistoryItem {
  id: string
  /** 用户自定义名称；省略时展示自动参数摘要 */
  name?: string
  status: ScanTaskStatus
  params: ScanTaskParams
  /** 类别；老记录没有该字段时按 el 补齐，两个页面各看各的 */
  category: ScanCategory
  /** 命中图片数 */
  totalImages: number
  /** 有结果的机台数，用于「3/10 台命中」这类摘要 */
  hitMachines: number
  machineCount: number
  elapsedMs: number
  createdAt: number
  finishedAt: number | null
  /** 是否至少有一个分支真正探测过；0 图但有诊断的记录靠它展示 */
  diagnosed: boolean
  /** 结果明细文件是否存在；文件被删或损坏时加载会返回 null */
  restorable: boolean
}

/** 持久化用的单个工作表原始二维数据 */
export interface ExcelSheetData {
  name: string
  data: (string | number | null)[][]
  rowCount: number
  colCount: number
}

/** 主进程文件选择器读取后的 `.xlsx` 工作簿载荷 */
export interface PickedExcelFile {
  name: string
  size: number
  sheets: ExcelSheetData[]
}

/** Excel 历史记录的筛选快照 */
export interface ExcelFilterSnapshot {
  sheetIndex: number
  selectedLines: string[]
  selectedDefects: string[]
  /** 选中的工序名；旧历史记录缺省时为 undefined，恢复时默认全选 */
  selectedProcesses?: string[]
}

/** Excel 解析历史列表项（只带摘要，由 .summary.json 提供） */
export interface ExcelHistoryItem {
  id: string
  /** 原始文件名 */
  fileName: string
  /** 用户自定义名称；省略时展示 fileName */
  name?: string
  /** 格式化后的文件大小 */
  size: string
  /** 工作表总数 */
  sheetCount: number
  /** 当前选定工作表名称 */
  activeSheetName: string
  /** 创建时间（毫秒时间戳） */
  createdAt: number
}

/** Excel 解析历史完整记录（用于恢复工作簿与筛选状态） */
export interface ExcelHistoryRecord {
  id: string
  fileName: string
  name?: string
  size: string
  createdAt: number
  sheets: ExcelSheetData[]
  filter: ExcelFilterSnapshot
}

/** 新增 Excel 解析历史记录参数 */
export interface SaveExcelHistoryParams {
  id: string
  fileName: string
  size: string
  createdAt: number
  sheets: ExcelSheetData[]
  filter: ExcelFilterSnapshot
}

/** 品类前置网络检查结果（见 ADR-0001） */
export interface NetworkCheckResult {
  ok: boolean
  online: boolean
  wifiSsid: string | null
  reason?: 'offline' | 'wrong-wifi'
  title?: string
  message?: string
}

export interface ElectronAPI {
  getVersion: () => Promise<string>
  /** 当前自动更新状态；主进程启动即维护，变化通过 onUpdateState 推送 */
  getUpdateState: () => Promise<UpdateState>
  /** 手动检查 GitHub Releases；自动检查由主进程按设置调度 */
  checkForUpdates: () => Promise<UpdateState>
  /** 下载已发现的新版本；免安装版不会执行 */
  downloadUpdate: () => Promise<UpdateState>
  /** 退出并安装已下载的更新；有运行中任务时会被拒绝 */
  installUpdate: () => Promise<UpdateState>
  /** 在浏览器打开 Releases 页面，供免安装版手动下载 zip */
  openUpdateReleasePage: () => Promise<string | null>
  /** 订阅更新状态变化，返回取消订阅函数 */
  onUpdateState: (listener: (state: UpdateState) => void) => () => void
  /** 打开系统目录选择框；用户取消时返回 null */
  pickDirectory: (options?: {
    title?: string
    defaultPath?: string
  }) => Promise<DirectoryInfo | null>

  /** 读取持久化配置；文件不存在时返回默认值 */
  readSettings: () => Promise<AppSettings>
  /** 设置文件的绝对路径；设置页用来展示备份位置 */
  getSettingsPath: () => Promise<string>
  /**
   * 设置某类扫描的入口根目录并识别机台：
   * - EL 校验并枚举 DC 根目录下的机台子目录；
   * - 力禧特 / 利珀 / 森标 AOI 解析子目录中的 .lnk（只读入口目录，不连机台网络）。
   */
  setupEntryRoot: (
    category: ScanCategory,
    entryRoot: string,
  ) => Promise<EntrySetupResult>
  /** 按某类已配置的入口根目录重新识别机台并与已有配置增量合并 */
  refreshEntryMachines: (category: ScanCategory) => Promise<EntrySetupResult>
  /** 清空某类入口目录及已识别机台，保留类型清单与面板偏好 */
  clearEntryRoot: (category: ScanCategory) => Promise<AppSettings>
  /** 局部更新复制与性能偏好，返回落盘后的完整配置 */
  savePreferences: (patch: Partial<AppPreferences>) => Promise<AppSettings>
  /** 覆盖某类扫描的可选不良清单与分组映射，返回落盘后的完整配置 */
  setTypeCatalog: (
    category: ScanCategory,
    types: string[],
    groups?: Record<string, string>,
  ) => Promise<AppSettings>

  /** 当前日志目录、今日文件与开关状态；日志未初始化时返回空目录 */
  getLogInfo: () => Promise<LogInfo>
  /** 在系统文件管理器里打开日志目录；失败返回可读错误，成功返回 null */
  openLogDir: () => Promise<string | null>
  /** 单向上报渲染层未捕获错误；不等待主进程，也不返回结果 */
  logRenderer: (entry: RendererLogEntry) => void

  /** 创建扫描任务（状态 pending），创建瞬间即可拿到进度快照 */
  createScanTask: (params: ScanTaskParams) => Promise<ScanTask>
  /** 启动任务；返回启动后的快照，后续进度通过 onScanTaskUpdate 推送 */
  startScanTask: (taskId: string) => Promise<ScanTask>
  pauseScanTask: (taskId: string) => Promise<ScanTask>
  resumeScanTask: (taskId: string) => Promise<ScanTask>
  cancelScanTask: (taskId: string) => Promise<ScanTask>
  getScanTask: (taskId: string) => Promise<ScanTask | null>
  /** 取任务图片分页，用于结果列表展示 */
  getScanTaskImages: (
    taskId: string,
    offset: number,
    limit: number,
  ) => Promise<{ images: ScannedImage[]; total: number }>
  /** 订阅任务快照变更，返回取消订阅函数 */
  onScanTaskUpdate: (listener: (task: ScanTask) => void) => () => void

  /**
   * 历史扫描记录，按创建时间倒序。
   * 默认保留最近 100 次，可在设置页调整。
   */
  listScanHistory: () => Promise<ScanHistoryItem[]>
  /** 读取某次历史任务的完整快照（含各机台结果与前 200 条预览） */
  loadScanHistory: (taskId: string) => Promise<ScanTask | null>
  /** 重命名单条扫描历史记录；传入空串恢复默认标题 */
  renameScanHistory: (
    taskId: string,
    name: string,
  ) => Promise<ScanHistoryItem[]>
  /** 删除单条历史记录，连带删除其结果文件 */
  deleteScanHistory: (taskId: string) => Promise<ScanHistoryItem[]>
  /** 清空历史记录；传入 category 时仅清空该类别 */
  clearScanHistory: (category?: ScanCategory) => Promise<ScanHistoryItem[]>
  /** 历史保留条数，写入配置持久化 */
  setHistoryLimit: (limit: number) => Promise<AppSettings>

  /** Excel 解析历史列表，按创建时间倒序 */
  listExcelHistory: () => Promise<ExcelHistoryItem[]>
  /** 读取某条 Excel 解析历史的完整记录 */
  loadExcelHistory: (id: string) => Promise<ExcelHistoryRecord | null>
  /** 保存一条新的 Excel 解析历史记录并按上限裁剪，返回最新列表 */
  saveExcelHistory: (
    params: SaveExcelHistoryParams,
  ) => Promise<ExcelHistoryItem[]>
  /** 静默更新指定 Excel 历史记录的筛选快照 */
  updateExcelHistoryFilter: (
    id: string,
    filter: ExcelFilterSnapshot,
  ) => Promise<ExcelHistoryItem | null>
  /** 重命名单条 Excel 解析历史；传入空串恢复默认文件名 */
  renameExcelHistory: (id: string, name: string) => Promise<ExcelHistoryItem[]>
  /** 删除单条 Excel 解析历史 */
  deleteExcelHistory: (id: string) => Promise<ExcelHistoryItem[]>
  /** 清空全部 Excel 解析历史 */
  clearExcelHistory: () => Promise<ExcelHistoryItem[]>
  /** Excel 历史保留条数，写入配置持久化 */
  setExcelHistoryLimit: (limit: number) => Promise<AppSettings>

  /**
   * 复制前的预检查：按勾选的机台与分组方式算出会复制多少张、建哪些子目录。
   * 界面在弹目录选择框之前调它，让用户先确认规模。
   */
  previewCopyPlan: (
    taskId: string,
    params: CopyTaskParams,
    /** 已选的目标目录；传入后才会统计会被改名 / 跳过 / 覆盖的张数 */
    targetDir?: string,
  ) => Promise<CopyPlanPreview>

  /**
   * 创建并启动复制任务。
   *
   * 必须先选好目标目录 —— 参数里的 targetDir 由调用方通过 pickDirectory 取得，
   * 主进程不再自己弹框，避免「对话框关掉了任务却已经开始」的时序问题。
   */
  startCopyTask: (
    taskId: string,
    targetDir: string,
    params: CopyTaskParams,
  ) => Promise<CopyTask>
  pauseCopyTask: (taskId: string) => Promise<CopyTask | null>
  resumeCopyTask: (taskId: string) => Promise<CopyTask | null>
  cancelCopyTask: (taskId: string) => Promise<CopyTask | null>
  /** 只重试失败的图片，已成功的不会重来 */
  retryCopyFailures: (taskId: string) => Promise<CopyTask | null>
  getCopyTask: (taskId: string) => Promise<CopyTask | null>
  /** 订阅复制任务快照变更 */
  onCopyTaskUpdate: (listener: (task: CopyTask) => void) => () => void
  /** 在系统文件管理器里打开目标目录；失败时返回可读错误，成功返回 null */
  revealCopyTarget: (targetDir: string) => Promise<string | null>

  /**
   * 强制重新探测力禧特 / 利珀机台的共享目录并写回配置。
   * 不传 keys 表示重探全部未删除的机台；返回更新后的完整配置。
   */
  reprobeShares: (
    category: 'lxt' | 'pl',
    keys?: string[],
  ) => Promise<AppSettings>

  /** 从默认下载目录弹出 `.xlsx` 文件选择框并返回所选路径；用户取消时返回 null */
  pickExcel: () => Promise<string | null>
  /** 从本地文件路径读取并解析 `.xlsx`，返回文件名、体积与所有工作表二维矩阵 */
  readExcelFile: (filePath: string) => Promise<PickedExcelFile>
  /** 解析 `.xlsx` 二进制内容并返回所有工作表的二维矩阵 */
  readExcel: (params: { data: Uint8Array }) => Promise<ExcelSheetData[]>
  /** 弹出另存为对话框并写入带样式的 xlsx；用户取消时返回 null */
  saveExcel: (params: {
    defaultName: string
    rows: (string | number | null | undefined)[][]
    sheetName?: string
  }) => Promise<string | null>
  /** 在系统文件管理器中打开文件所在目录并高亮定位该文件 */
  showItemInFolder: (filePath: string) => Promise<void>
  /** 检查当前设备的本地联网状态与 WiFi 是否满足指定品类的前置网络条件 */
  checkNetwork: (category: ScanCategory) => Promise<NetworkCheckResult>
  /** 统计当前缓存与应用全部数据的磁盘占用（字节） */
  getStorageUsage: () => Promise<StorageUsage>
  /** 标记清理缓存或清空全部数据并重启应用（新进程启动最早期无锁删除） */
  cleanupStorageAndRelaunch: (
    mode: StorageCleanupMode,
  ) => Promise<StorageCleanupResult>

  /** 渲染进程内同步设置缩放倍率（webFrame.setZoomFactor），供缩放动画逐帧调用 */
  setZoomFactor: (factor: number) => void
}

/**
 * IPC 通道描述表。
 *
 * 以前 42 条 invoke 通道在 preload 与 main 各写一遍，事件通道又在 emitter
 * 里写一遍；TypeScript 只检查方法名，不检查字符串，typo、漏注册、preload
 * 多一个方法都能通过编译。这里按 ElectronAPI 的方法名集中声明通道：
 *
 * - preload 的 invoke 方法由它生成；
 * - main 的 handle() 只接受 descriptor 里的方法名，并从这里取通道；
 * - 事件与 send-only 通道各有一张表，两端的常量都引用它。
 *
 * 新增方法时先改 `ElectronAPI`，类型会要求这里同步补齐。
 */
type InvokeMethod = {
  [K in keyof ElectronAPI]: ElectronAPI[K] extends (
    ...args: never[]
  ) => Promise<unknown>
    ? K
    : never
}[keyof ElectronAPI]

export const IPC_INVOKE = {
  getVersion: 'app:version',

  getUpdateState: 'update:get-state',
  checkForUpdates: 'update:check',
  downloadUpdate: 'update:download',
  installUpdate: 'update:install',
  openUpdateReleasePage: 'update:open-release-page',

  pickDirectory: 'fs:pick-directory',

  readSettings: 'settings:read',
  getSettingsPath: 'settings:path',
  setupEntryRoot: 'settings:setup-entry-root',
  refreshEntryMachines: 'settings:refresh-entry-machines',
  clearEntryRoot: 'settings:clear-entry-root',
  savePreferences: 'settings:save-preferences',
  setTypeCatalog: 'settings:set-type-catalog',

  getLogInfo: 'logs:info',
  openLogDir: 'logs:open',

  createScanTask: 'scan:create',
  startScanTask: 'scan:start',
  pauseScanTask: 'scan:pause',
  resumeScanTask: 'scan:resume',
  cancelScanTask: 'scan:cancel',
  getScanTask: 'scan:get',
  getScanTaskImages: 'scan:images',

  listScanHistory: 'history:list',
  loadScanHistory: 'history:load',
  renameScanHistory: 'history:rename',
  deleteScanHistory: 'history:delete',
  clearScanHistory: 'history:clear',
  setHistoryLimit: 'history:set-limit',

  listExcelHistory: 'excel-history:list',
  loadExcelHistory: 'excel-history:load',
  saveExcelHistory: 'excel-history:save',
  updateExcelHistoryFilter: 'excel-history:update-filter',
  renameExcelHistory: 'excel-history:rename',
  deleteExcelHistory: 'excel-history:delete',
  clearExcelHistory: 'excel-history:clear',
  setExcelHistoryLimit: 'excel-history:set-limit',

  previewCopyPlan: 'copy:preview',
  startCopyTask: 'copy:start',
  pauseCopyTask: 'copy:pause',
  resumeCopyTask: 'copy:resume',
  cancelCopyTask: 'copy:cancel',
  retryCopyFailures: 'copy:retry',
  getCopyTask: 'copy:get',
  revealCopyTarget: 'copy:reveal',

  reprobeShares: 'share:reprobe',

  pickExcel: 'fs:pick-excel',
  readExcelFile: 'fs:read-excel-file',
  readExcel: 'fs:read-excel',
  saveExcel: 'fs:save-excel',
  showItemInFolder: 'fs:show-item-in-folder',
  checkNetwork: 'net:check-network',
  getStorageUsage: 'storage:usage',
  cleanupStorageAndRelaunch: 'storage:cleanup-relaunch',
} as const satisfies Record<InvokeMethod, string>

export type IpcInvokeMethod = keyof typeof IPC_INVOKE

/** main → renderer 的单向事件 */
export const IPC_EVENTS = {
  updateState: 'update:state',
  scanTaskUpdate: 'scan:task-update',
  copyTaskUpdate: 'copy:task-update',
} as const

/** renderer → main 的单向发送（不等待结果） */
export const IPC_SEND = {
  logRenderer: 'log:renderer',
} as const
