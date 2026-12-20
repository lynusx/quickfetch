import { NavLink as RouterNavLink } from 'react-router'
import { ArrowDownToLine, RotateCw } from 'lucide-react'
import {
  Box,
  Center,
  Group,
  Indicator,
  Loader,
  Progress,
  Text,
  Tooltip,
  Transition,
} from '@mantine/core'

import type { UpdateState } from '@shared/ipc'
import { ROUTES } from '@/routes/paths'
import { useShallow } from 'zustand/react/shallow'
import { useUpdateStore } from './updateStore'
import classes from './sidebar-update-banner.module.css'

const LABEL_TRANSITION_DURATION = 150
const UPDATE_SETTINGS_TO = `${ROUTES.SETTINGS}?section=update`

type ActivePhase = 'available' | 'downloading' | 'downloaded' | 'installing'

interface BannerModel {
  phase: ActivePhase
  title: string
  subtitle?: string
  percent?: number
  tooltip: string
  showCollapsedDot: boolean
}

const resolveBannerModel = (state: UpdateState | null): BannerModel | null => {
  if (!state) return null

  const versionTag = state.availableVersion ? `v${state.availableVersion}` : ''
  const clampedPercent = Math.max(0, Math.min(100, Math.round(state.percent)))

  switch (state.phase) {
    case 'available':
      if (!state.availableVersion) return null
      // 安装版自动检查命中的新版本会立即进入静默下载，不先闪一下“新版本”横幅
      if (!state.lastCheckManual && state.installMode === 'installed') {
        return null
      }
      return {
        phase: 'available',
        title: `新版本 ${versionTag}`,
        tooltip: `发现新版本 ${versionTag}`,
        showCollapsedDot: true,
      }
    case 'downloading':
      // 启动静默下载期间侧边栏保持安静，直到下载就绪再提示
      if (state.silentDownload) return null
      return {
        phase: 'downloading',
        title: '下载更新',
        percent: clampedPercent,
        tooltip: versionTag
          ? `正在下载 ${versionTag} (${clampedPercent}%)`
          : `正在下载更新 (${clampedPercent}%)`,
        showCollapsedDot: false,
      }
    case 'downloaded':
      return {
        phase: 'downloaded',
        title: versionTag ? `${versionTag} 已就绪` : '更新已就绪',
        subtitle: '前往重启安装',
        tooltip: versionTag
          ? `${versionTag} 已就绪，点击前往安装`
          : '更新已就绪，点击前往安装',
        showCollapsedDot: true,
      }
    case 'installing':
      return {
        phase: 'installing',
        title: '正在安装…',
        tooltip: '正在安装更新…',
        showCollapsedDot: false,
      }
    default:
      return null
  }
}

interface SidebarUpdateBannerProps {
  collapsed: boolean
}

/**
 * 侧边栏左下角（设置项上方）的紧凑更新入口条。
 *
 * 仅在有新版本、下载中、已就绪待安装或安装中时出现；
 * 点击统一跳转「设置 → 更新」，由设置页承载下载、任务阻塞与安装确认。
 */
export const SidebarUpdateBanner = ({
  collapsed,
}: SidebarUpdateBannerProps) => {
  const model = useUpdateStore(
    useShallow((store) => resolveBannerModel(store.state)),
  )

  if (!model) return null

  const renderIcon = () => {
    if (model.phase === 'downloading' || model.phase === 'installing') {
      return <Loader size={14} color="blue" />
    }

    if (model.phase === 'downloaded') {
      return (
        <RotateCw
          size={16}
          strokeWidth={1.75}
          color="var(--mantine-color-green-filled)"
        />
      )
    }

    return (
      <ArrowDownToLine
        size={16}
        strokeWidth={1.75}
        color="var(--mantine-color-green-filled)"
      />
    )
  }

  return (
    <Tooltip label={model.tooltip} position="right" disabled={!collapsed}>
      <RouterNavLink
        to={UPDATE_SETTINGS_TO}
        className={classes.banner}
        data-phase={model.phase}
        data-collapsed={collapsed ? '' : undefined}
        aria-label={model.tooltip}
      >
        <Center component="span" w={16} h={16} inline style={{ flexShrink: 0 }}>
          <Indicator
            inline
            color="green"
            size={7}
            offset={1}
            disabled={!(collapsed && model.showCollapsedDot)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {renderIcon()}
          </Indicator>
        </Center>

        <Transition
          mounted={!collapsed}
          transition="fade"
          duration={LABEL_TRANSITION_DURATION}
          timingFunction="ease"
        >
          {(styles) => (
            <Box
              miw={0}
              flex={1}
              ps="sm"
              style={{ ...styles, overflow: 'hidden' }}
            >
              <Group justify="space-between" gap={6} wrap="nowrap" miw={0}>
                <Text
                  fz="xs"
                  fw={model.phase === 'downloaded' ? 600 : 500}
                  lh={1.35}
                  truncate
                  miw={0}
                >
                  {model.title}
                </Text>
                {model.percent !== undefined ? (
                  <Text
                    fz="xs"
                    fw={600}
                    lh={1.35}
                    c="blue"
                    className="tabular"
                    style={{ flexShrink: 0 }}
                  >
                    {model.percent}%
                  </Text>
                ) : null}
              </Group>

              {model.subtitle ? (
                <Text fz="xs" c="dimmed" lh={1.3} truncate>
                  {model.subtitle}
                </Text>
              ) : null}
            </Box>
          )}
        </Transition>

        {!collapsed && model.percent !== undefined ? (
          <Progress
            value={model.percent}
            size={3}
            radius={0}
            color="blue"
            pos="absolute"
            left={0}
            right={0}
            bottom={0}
            aria-hidden="true"
          />
        ) : null}
      </RouterNavLink>
    </Tooltip>
  )
}
