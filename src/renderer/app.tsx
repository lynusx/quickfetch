import { useEffect } from 'react'
import { MantineProvider } from '@mantine/core'
import { DatesProvider } from '@mantine/dates'
import { Notifications } from '@mantine/notifications'

import { NetworkGuardModal } from '@/features/scan/networkGuard'
import {
  selectPreferences,
  useSettingsStore,
} from '@/features/settings/settingsStore'
import { useUpdateBridge } from '@/features/update/useUpdateBridge'
import {
  useApplyDensity,
  useApplyScale,
  useResolvedAppearance,
} from '@/lib/appearance'
import { AppRoutes } from './routes/app-routes'
import { appTheme } from './theme'

/**
 * 主题根：MantineProvider 由设置页「明暗」偏好（跟随系统 / 浅色 / 深色）实时解析 forceColorScheme。
 */
function App() {
  const loadSettings = useSettingsStore((state) => state.load)
  const hydrated = useSettingsStore((state) => state.settings !== null)
  const { appearance, density, scale } = useSettingsStore(selectPreferences)
  const resolvedAppearance = useResolvedAppearance(appearance, hydrated)

  useApplyDensity(density, hydrated)
  useApplyScale(scale, hydrated)
  useUpdateBridge()

  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  return (
    <MantineProvider theme={appTheme} forceColorScheme={resolvedAppearance}>
      <DatesProvider settings={{ locale: 'zh-cn', firstDayOfWeek: 1 }}>
        <Notifications position="bottom-right" zIndex={1000} />
        <NetworkGuardModal />
        <AppRoutes />
      </DatesProvider>
    </MantineProvider>
  )
}

export default App
