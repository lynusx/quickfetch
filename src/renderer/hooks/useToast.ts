import { useCallback } from 'react'
import { notifications } from '@mantine/notifications'

export type ToastType = 'success' | 'error' | 'info'

const ERROR_TOAST_DURATION_MS = 6000
export const DEFAULT_TOAST_DURATION_MS = 4000

const COLOR_BY_TYPE: Record<ToastType, string> = {
  success: 'green',
  error: 'red',
  info: 'blue',
}

/**
 * 统一 Toast 封装（title, description?, type），实际渲染交给 App 根部的 <Notifications />。
 * 错误提示适当延长停留时间，便于现场阅读排查指引。
 */
export const useToast = () => {
  const showToast = useCallback(
    (title: string, description?: string, type: ToastType = 'info') => {
      notifications.show({
        title: description ? title : undefined,
        message: description || title,
        color: COLOR_BY_TYPE[type],
        autoClose:
          type === 'error'
            ? ERROR_TOAST_DURATION_MS
            : DEFAULT_TOAST_DURATION_MS,
      })
    },
    [],
  )

  return { showToast }
}
