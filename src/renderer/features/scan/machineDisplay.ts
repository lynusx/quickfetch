import type { ScanCategory } from '@shared/ipc'

const PL_CD_RE = /^(\d+)([CD])$/i

/**
 * 利珀 PL 机台在前端展示时统一将后缀 C→A、D→B（如 3C→3A、3D→3B），
 * 仅作用于前端展示，底层扫描 key 与实际共享路径保持原始名称。
 */
export const formatMachineName = (
  category: ScanCategory,
  name: string,
): string => {
  if (category !== 'pl') return name
  return name.replace(
    PL_CD_RE,
    (_, digits: string, suffix: string) =>
      `${digits}${suffix.toUpperCase() === 'C' ? 'A' : 'B'}`,
  )
}

/** 格式化带厂区前缀的机台 key（如 `西区/3C` → `西区/3A`） */
export const formatMachineKey = (
  category: ScanCategory,
  key: string,
): string => {
  if (category !== 'pl') return key
  const slash = key.indexOf('/')
  if (slash < 0) return formatMachineName(category, key)
  const plant = key.slice(0, slash)
  const name = key.slice(slash + 1)
  return `${plant}/${formatMachineName(category, name)}`
}
