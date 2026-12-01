import { Fragment } from 'react'
import { NavLink as RouterNavLink, useLocation } from 'react-router'
import {
  Camera,
  Copy,
  Crosshair,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Table2,
} from 'lucide-react'
import {
  ActionIcon,
  AppShell,
  Divider,
  Group,
  Indicator,
  NavLink,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core'
import { useOs } from '@mantine/hooks'
import { SCAN_CATEGORY_LABEL } from '@shared/scanCategories'

import { BrandMark } from '@/components/brand-mark/brand-mark'
import { UpdateBadge, useHasAvailableUpdate } from '@/features/update'
import { ROUTES } from '@/routes/paths'
import classes from './app-sidebar.module.css'

const NAV_GROUPS = [
  {
    id: 'find',
    label: '找图',
    items: [
      {
        label: SCAN_CATEGORY_LABEL.el,
        to: ROUTES.EL,
        icon: Copy,
      },
      {
        label: SCAN_CATEGORY_LABEL.aoi,
        to: ROUTES.AOI,
        icon: Camera,
      },
      {
        label: SCAN_CATEGORY_LABEL.lxt,
        to: ROUTES.LXT_EL,
        icon: Search,
      },
      {
        label: SCAN_CATEGORY_LABEL.pl,
        to: ROUTES.LP_PL,
        icon: Crosshair,
      },
    ],
  },
  {
    id: 'data',
    label: '数据',
    items: [
      {
        label: 'Excel 解析',
        to: ROUTES.EXCEL_PARSE,
        icon: Table2,
      },
    ],
  },
]

interface AppSidebarProps {
  collapsed: boolean
  onToggle: () => void
}

export const AppSidebar = ({ collapsed, onToggle }: AppSidebarProps) => {
  const { pathname } = useLocation()
  const os = useOs()
  const shortcutHint = os === 'macos' || os === 'ios' ? '⌘B' : 'Ctrl+B'
  const hasUpdate = useHasAvailableUpdate()
  const isSettingsActive = pathname === ROUTES.SETTINGS
  const settingsTo = hasUpdate
    ? `${ROUTES.SETTINGS}?section=update`
    : ROUTES.SETTINGS

  const navLinkClassNames = collapsed
    ? {
        root: `${classes.navLink} ${classes.collapsedLink}`,
        body: classes.collapsedBody,
        section: classes.collapsedSection,
      }
    : {
        root: classes.navLink,
      }

  return (
    <>
      <AppShell.Section className={classes.brandSection}>
        <Group
          justify={collapsed ? 'center' : 'space-between'}
          gap="xs"
          wrap="nowrap"
          w="100%"
          px={collapsed ? 0 : 4}
        >
          {!collapsed ? (
            <Group gap="xs" wrap="nowrap" miw={0}>
              <BrandMark />
              <Text fw={700} fz="md" truncate>
                秒取
              </Text>
            </Group>
          ) : null}

          <Tooltip
            label={
              collapsed
                ? `展开侧边栏 (${shortcutHint})`
                : `收起侧边栏 (${shortcutHint})`
            }
            position="right"
          >
            <ActionIcon
              variant="subtle"
              color="gray"
              size="md"
              onClick={onToggle}
              aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
            >
              {collapsed ? (
                <PanelLeftOpen size={16} strokeWidth={1.75} />
              ) : (
                <PanelLeftClose size={16} strokeWidth={1.75} />
              )}
            </ActionIcon>
          </Tooltip>
        </Group>
      </AppShell.Section>

      <AppShell.Section grow component={ScrollArea} scrollbarSize={6} px="xs">
        <Stack gap={collapsed ? 'xs' : 'md'} pt={4}>
          {NAV_GROUPS.map((group, groupIndex) => (
            <Fragment key={group.id}>
              {collapsed && groupIndex > 0 ? <Divider my={2} /> : null}
              <Stack gap={4}>
                {!collapsed ? (
                  <Text fz="xs" fw={500} c="dimmed" px="xs">
                    {group.label}
                  </Text>
                ) : null}

                {group.items.map((item) => {
                  const isActive = item.to === pathname
                  const Icon = item.icon

                  return (
                    <Tooltip
                      key={item.to}
                      label={item.label}
                      position="right"
                      disabled={!collapsed}
                    >
                      <NavLink
                        component={RouterNavLink}
                        to={item.to}
                        active={isActive}
                        label={collapsed ? undefined : item.label}
                        leftSection={<Icon size={16} strokeWidth={1.75} />}
                        classNames={navLinkClassNames}
                        aria-label={collapsed ? item.label : undefined}
                      />
                    </Tooltip>
                  )
                })}
              </Stack>
            </Fragment>
          ))}
        </Stack>
      </AppShell.Section>

      <AppShell.Section px="xs" pb="xs">
        <Tooltip
          label={hasUpdate ? '设置（有新版本）' : '设置'}
          position="right"
          disabled={!collapsed}
        >
          <NavLink
            component={RouterNavLink}
            to={settingsTo}
            active={isSettingsActive}
            label={
              collapsed ? undefined : (
                <Group justify="space-between" gap="xs" wrap="nowrap">
                  <span>设置</span>
                  <UpdateBadge />
                </Group>
              )
            }
            leftSection={
              <Indicator
                inline
                color="green"
                size={7}
                offset={1}
                disabled={!(collapsed && hasUpdate)}
                className={classes.iconIndicator}
              >
                <Settings size={16} strokeWidth={1.75} />
              </Indicator>
            }
            classNames={navLinkClassNames}
            aria-label={
              collapsed ? (hasUpdate ? '设置（有新版本）' : '设置') : undefined
            }
          />
        </Tooltip>
      </AppShell.Section>
    </>
  )
}
