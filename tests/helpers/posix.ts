/**
 * 路径由 join 拼出来：Windows 是 `\`，macOS/Linux 是 `/`。
 * 断言与假 reader 比较前统一成 `/`，两种平台跑同一套用例。
 */
export const asPosix = (value: string): string => value.replaceAll('\\', '/')
