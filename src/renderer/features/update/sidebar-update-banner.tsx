import { NavLink as RouterNavLink } from 'react-router'
import { ArrowDownToLine, RotateCw } from 'lucide-react'
import { Indicator, Loader, Text, Tooltip, Transition } from '@mantine/core'

import type { UpdateState } from '@shared/ipc'
import { ROUTES } from '@/routes/paths'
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
      return {
        phase: 'available',
        title: `新版本 ${versionTag}`,
        tooltip: `发现新版本 ${versionTag}`,
        showCollapsedDot: true,
      }
    case 'downloading':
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
  const state = useUpdateStore((store) => store.state)
  const model = resolveBannerModel(state)

  if (!model) return null

  const renderIcon = () => {
    if (model.phase === 'downloading' || model.phase === 'installing') {
      return <Loader size={14} color="blue" />
    }

    if (model.phase === 'downloaded') {
      return (
        <RotateCw size={16} strokeWidth={1.75} className={classes.iconGreen} />
      )
    }

    return (
      <ArrowDownToLine
        size={16}
        strokeWidth={1.75}
        className={classes.iconGreen}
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
        <span className={classes.iconSlot}>
          <Indicator
            inline
            color="green"
            size={7}
            offset={1}
            disabled={!(collapsed && model.showCollapsedDot)}
            className={classes.iconIndicator}
          >
            {renderIcon()}
          </Indicator>
        </span>

        <Transition
          mounted={!collapsed}
          transition="fade"
          duration={LABEL_TRANSITION_DURATION}
          timingFunction="ease"
        >
          {(styles) => (
            <div className={classes.body} style={styles}>
              <div className={classes.titleRow}>
                <Text
                  fz="xs"
                  fw={model.phase === 'downloaded' ? 600 : 500}
                  lh={1.35}
                  className={classes.title}
                >
                  {model.title}
                </Text>
                {model.percent !== undefined ? (
                  <Text
                    fz="xs"
                    fw={600}
                    lh={1.35}
                    className={`${classes.percent} tabular`}
                  >
                    {model.percent}%
                  </Text>
                ) : null}
              </div>

              {model.subtitle ? (
                <Text fz="xs" c="dimmed" lh={1.3} className={classes.subtitle}>
                  {model.subtitle}
                </Text>
              ) : null}
            </div>
          )}
        </Transition>

        {!collapsed && model.percent !== undefined ? (
          <div className={classes.progressTrack} aria-hidden="true">
            <div
              className={classes.progressBar}
              style={{ width: `${model.percent}%` }}
            />
          </div>
        ) : null}
      </RouterNavLink>
    </Tooltip>
  )
}
