/**
 * 历史记录的保留策略与重命名校验（扫描历史与 Excel 解析历史共用）。
 *
 * 单独放一个文件是为了避免 settings.ts 与各 history store 互相 import：
 * 前者要校验条数上限，后者要实现裁剪，抽出来两边都只依赖这里。
 */
export const DEFAULT_HISTORY_LIMIT = 100

/** 任务快照里保留的预览条数；实时快照与历史恢复共用，避免两边口径漂移 */
export const PREVIEW_LIMIT = 200

/** 全 App 历史记录保留上限 */
export const MAX_HISTORY_LIMIT = 100

/** 历史记录自定义名称最大字符数 */
export const HISTORY_NAME_MAX_LENGTH = 60

/** 设置页滑杆与主进程校验共用一份区间 */
export const HISTORY_LIMIT_RANGE = {
  min: 1,
  max: MAX_HISTORY_LIMIT,
  step: 1,
}

/** 把任意输入收进合法区间，误填 0 或负数也不会把历史功能关死 */
export const normalizeHistoryLimit = (value: unknown): number => {
  const parsed =
    typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)

  if (!Number.isFinite(parsed)) return DEFAULT_HISTORY_LIMIT

  return Math.max(1, Math.min(MAX_HISTORY_LIMIT, Math.round(parsed)))
}

/** 规范化自定义历史名称：trim 并截断至最大长度，空串返回 undefined（恢复默认标题） */
export const normalizeHistoryName = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().slice(0, HISTORY_NAME_MAX_LENGTH)
  return trimmed.length > 0 ? trimmed : undefined
}
