import { useMemo, useState } from 'react'
import { NavLink as RouterNavLink, useLocation } from 'react-router'
import {
  Camera,
  Copy,
  Crosshair,
  Search,
  Settings,
  Table2,
  type LucideIcon,
} from 'lucide-react'
import {
  AppShell,
  Divider,
  FloatingIndicator,
  Group,
  Indicator,
  NavLink,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  Transition,
  UnstyledButton,
} from '@mantine/core'
import { SCAN_CATEGORY_LABEL } from '@shared/scanCategories'

import { BrandMark } from '@/components/brand-mark/brand-mark'
import { UpdateBadge, useHasAvailableUpdate } from '@/features/update'
import { ROUTES } from '@/routes/paths'
import classes from './app-sidebar.module.css'

const LABEL_TRANSITION_DURATION = 150
const INDICATOR_TRANSITION_DURATION = 180

const TOGGLE_SHORTCUT_LABEL =
  typeof navigator !== 'undefined' && /mac/i.test(navigator.userAgent)
    ? '⌘B'
    : 'Ctrl+B'

interface NavItemConfig {
  label: string
  to: string
  icon: LucideIcon
}

interface NavGroupConfig {
  id: string
  label: string
  items: NavItemConfig[]
}

const NAV_GROUPS: NavGroupConfig[] = [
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

const mainNavLinkClassNames = {
  root: `${classes.navLink} ${classes.mainNavLink}`,
  section: classes.navSection,
  body: classes.navBody,
}

const footerNavLinkClassNames = {
  root: classes.navLink,
  section: classes.navSection,
  body: classes.navBody,
}

interface NavGroupSectionProps {
  group: NavGroupConfig
  showCollapsedDivider: boolean
  collapsed: boolean
  pathname: string
}

const NavGroupSection = ({
  group,
  showCollapsedDivider,
  collapsed,
  pathname,
}: NavGroupSectionProps) => {
  const [groupListRef, setGroupListRef] = useState<HTMLDivElement | null>(null)
  const [itemControls, setItemControls] = useState<
    Record<string, HTMLDivElement | null>
  >({})

  const itemRefCallbacks = useMemo(
    () =>
      Object.fromEntries(
        group.items.map((item) => [
          item.to,
          (node: HTMLDivElement | null) => {
            setItemControls((prev) =>
              prev[item.to] === node ? prev : { ...prev, [item.to]: node },
            )
          },
        ]),
      ),
    [group.items],
  )

  const activeItemPath =
    group.items.find((item) => item.to === pathname)?.to ?? null
  const isActiveInGroup = activeItemPath !== null

  const [navState, setNavState] = useState<{
    lastPath: string
    wasActive: boolean
    shouldSlide: boolean
  }>(() => ({
    lastPath: activeItemPath ?? group.items[0].to,
    wasActive: isActiveInGroup,
    shouldSlide: false,
  }))

  if (
    isActiveInGroup !== navState.wasActive ||
    (activeItemPath !== null && activeItemPath !== navState.lastPath)
  ) {
    setNavState({
      lastPath: activeItemPath ?? navState.lastPath,
      wasActive: isActiveInGroup,
      shouldSlide: navState.wasActive && isActiveInGroup,
    })
  }

  const indicatorTarget =
    (activeItemPath ? itemControls[activeItemPath] : null) ??
    itemControls[navState.lastPath] ??
    null

  return (
    <Stack ref={setGroupListRef} gap={4} className={classes.navGroup}>
      <FloatingIndicator
        target={indicatorTarget}
        parent={groupListRef}
        className={classes.navIndicator}
        transitionDuration={
          navState.shouldSlide ? INDICATOR_TRANSITION_DURATION : 0
        }
        mod={{ visible: isActiveInGroup }}
      />
      <div className={classes.groupHeader}>
        <Transition
          mounted={!collapsed}
          transition="fade"
          duration={LABEL_TRANSITION_DURATION}
          timingFunction="ease"
        >
          {(styles) => (
            <Text
              fz="xs"
              fw={500}
              c="dimmed"
              truncate
              className={classes.groupLabel}
              style={styles}
            >
              {group.label}
            </Text>
          )}
        </Transition>

        {showCollapsedDivider ? (
          <Transition
            mounted={collapsed}
            transition="fade"
            duration={LABEL_TRANSITION_DURATION}
            timingFunction="ease"
          >
            {(styles) => (
              <Divider className={classes.groupDivider} style={styles} />
            )}
          </Transition>
        ) : null}
      </div>

      {group.items.map((item) => {
        const isActive = item.to === pathname
        const Icon = item.icon

        return (
          <div key={item.to} ref={itemRefCallbacks[item.to]}>
            <Tooltip label={item.label} position="right" disabled={!collapsed}>
              <NavLink
                component={RouterNavLink}
                to={item.to}
                active={isActive}
                label={
                  <Transition
                    mounted={!collapsed}
                    transition="fade"
                    duration={LABEL_TRANSITION_DURATION}
                    timingFunction="ease"
                  >
                    {(styles) => (
                      <span className={classes.navLabel} style={styles}>
                        {item.label}
                      </span>
                    )}
                  </Transition>
                }
                leftSection={<Icon size={16} strokeWidth={1.75} />}
                classNames={mainNavLinkClassNames}
                aria-label={collapsed ? item.label : undefined}
              />
            </Tooltip>
          </div>
        )
      })}
    </Stack>
  )
}

interface AppSidebarProps {
  collapsed: boolean
  onToggleCollapsed: () => void
}

export const AppSidebar = ({
  collapsed,
  onToggleCollapsed,
}: AppSidebarProps) => {
  const { pathname } = useLocation()
  const hasUpdate = useHasAvailableUpdate()

  const isSettingsActive = pathname === ROUTES.SETTINGS
  const settingsTo = hasUpdate
    ? `${ROUTES.SETTINGS}?section=update`
    : ROUTES.SETTINGS

  const toggleLabel = collapsed ? '展开侧边栏' : '折叠侧边栏'

  return (
    <>
      <AppShell.Section className={classes.brandSection}>
        <Group gap="xs" wrap="nowrap" w="100%" miw={0}>
          <Tooltip
            label={`${toggleLabel} (${TOGGLE_SHORTCUT_LABEL})`}
            position={collapsed ? 'right' : 'bottom-start'}
            openDelay={400}
          >
            <UnstyledButton
              type="button"
              className={classes.brandButton}
              onClick={onToggleCollapsed}
              aria-label={toggleLabel}
            >
              <BrandMark />
            </UnstyledButton>
          </Tooltip>
          <Transition
            mounted={!collapsed}
            transition="fade"
            duration={LABEL_TRANSITION_DURATION}
            timingFunction="ease"
          >
            {(styles) => (
              <Text fw={700} fz="md" truncate style={styles}>
                秒取
              </Text>
            )}
          </Transition>
        </Group>
      </AppShell.Section>

      <AppShell.Section grow component={ScrollArea} scrollbarSize={6} px="xs">
        <Stack gap="md" pt={4}>
          {NAV_GROUPS.map((group, groupIndex) => (
            <NavGroupSection
              key={group.id}
              group={group}
              showCollapsedDivider={groupIndex > 0}
              collapsed={collapsed}
              pathname={pathname}
            />
          ))}
        </Stack>
      </AppShell.Section>

      <AppShell.Section className={classes.footerSection} px="xs" pb="xs">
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
              <Transition
                mounted={!collapsed}
                transition="fade"
                duration={LABEL_TRANSITION_DURATION}
                timingFunction="ease"
              >
                {(styles) => (
                  <span className={classes.settingsLabel} style={styles}>
                    <span>设置</span>
                    <UpdateBadge />
                  </span>
                )}
              </Transition>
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
            classNames={footerNavLinkClassNames}
            aria-label={
              collapsed ? (hasUpdate ? '设置（有新版本）' : '设置') : undefined
            }
          />
        </Tooltip>
      </AppShell.Section>
    </>
  )
}
