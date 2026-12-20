import type { ScanCategory } from './ipc'

/**
 * 现场网络环境的唯一说明。
 *
 * - EL 共享盘在 JA-PC 网络内；
 * - 其余三类（力禧特 EL / 利珀 PL / 森标 AOI）的机台在 JA-PDA 无线网内，认证域是 JASOLAR。
 *
 * 这里收成一份常量与按类别取文案的函数，主进程与界面共用，改一次就全变。
 */

/** EL 共享盘所在的网络名 */
export const EL_NETWORK_NAME = 'JA-PC'

/** 其余三类机台（力禧特 / 利珀 / 森标 AOI）所在的无线网名 */
export const NETWORK_NAME = 'JA-PDA'

/** 网络凭据的域 */
export const AUTH_DOMAIN = 'JASOLAR'

/** 按扫描品类返回断网/不可达时的提示 */
export const networkHintFor = (category: ScanCategory): string =>
  category === 'el'
    ? `EL 共享盘需在办公网络（如 ${EL_NETWORK_NAME} 或有线网络）下访问，请先切换网络再重试`
    : `机台位于 ${NETWORK_NAME}，请先连接 ${NETWORK_NAME} 再重试`

/** 断网自动暂停后的恢复提示（不含「再重试」，避免与「继续」按钮冲突） */
export const networkResumeHintFor = (category: ScanCategory): string =>
  category === 'el'
    ? `请先切换至办公网络（如 ${EL_NETWORK_NAME} 或有线网络），恢复后点「继续」`
    : `请先连接 ${NETWORK_NAME}，恢复后点「继续」`

/** 断网/不可达时的默认提示（JA-PDA）；主进程未传类别时的兜底文案 */
export const NETWORK_HINT = networkHintFor('lxt')

/** 未认证时的统一提示 */
export const AUTH_HINT = `请用资源管理器打开该地址并输入账号密码（域 ${AUTH_DOMAIN}），凭据会被系统记住`
