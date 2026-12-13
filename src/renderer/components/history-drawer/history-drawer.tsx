import { useState } from 'react'
import type { ReactNode } from 'react'
import { History, Pencil, Trash2, TriangleAlert } from 'lucide-react'
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Center,
  Collapse,
  Drawer,
  EmptyState,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'

import { ConfirmModal } from '@/components/confirm-modal'
import { TopbarActionButton } from '@/components/topbar-action-button/topbar-action-button'
import { HistoryRenameInput } from './history-rename-input'
import classes from './history-drawer.module.css'

export interface HistoryDrawerItem {
  id: string
  name?: string
}

export interface HistoryDrawerProps<T extends HistoryDrawerItem> {
  /** 标题（如「扫描历史」/「解析历史」），同时用于顶栏按钮 Tooltip、抽屉标题与 aria-label */
  title: string
  items: T[]
  limit: number
  loading: boolean
  error: string | null
  activeId: string | null
  /** 正在恢复中的记录 id（用于行级忙碌态与并发保护） */
  restoringId: string | null
  /** 禁止恢复时的提示文案（如扫描/复制/解析进行中） */
  disabledReason?: string | null
  emptyDescription: string
  clearButtonLabel: string
  clearConfirmTitle: string
  clearConfirmDescription: string
  /** 行内重命名输入框占位文案 */
  getRenamePlaceholder: (item: T) => string
  /** 正常态单行内容（置于触发按钮内部） */
  renderItemContent: (item: T) => ReactNode
  /** 行内重命名态输入框下方的辅助摘要 */
  renderEditSubtitle: (item: T) => ReactNode
  /** 恢复指定记录；返回 true 时自动关闭抽屉，返回 false 时保持打开 */
  onRestore: (item: T) => Promise<boolean> | boolean
  onRename: (item: T, nextName: string) => Promise<void> | void
  onRemove: (id: string) => Promise<void> | void
  onClear: () => Promise<void> | void
}

/**
 * 通用历史记录抽屉（顶栏 `TopbarActionButton` + 480px 右侧 `Drawer` + 行内重命名/删除并发锁 + 清空确认弹窗）。
 */
export const HistoryDrawer = <T extends HistoryDrawerItem>({
  title,
  items,
  limit,
  loading,
  error,
  activeId,
  restoringId,
  disabledReason,
  emptyDescription,
  clearButtonLabel,
  clearConfirmTitle,
  clearConfirmDescription,
  getRenamePlaceholder,
  renderItemContent,
  renderEditSubtitle,
  onRestore,
  onRename,
  onRemove,
  onClear,
}: HistoryDrawerProps<T>) => {
  const [open, { open: openDrawer, close: closeDrawer }] = useDisclosure(false)
  const [confirmClear, { open: openConfirmClear, close: closeConfirmClear }] =
    useDisclosure(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)

  const handleCloseDrawer = () => {
    setEditingId(null)
    closeDrawer()
  }

  const handleRestore = async (item: T): Promise<void> => {
    if (restoringId || disabledReason) return
    const shouldClose = await onRestore(item)
    if (shouldClose) {
      handleCloseDrawer()
    }
  }

  const handleRenameCommit = async (
    item: T,
    rawName: string,
  ): Promise<void> => {
    setEditingId(null)
    const trimmed = rawName.trim()
    if (trimmed === (item.name ?? '')) return

    setRenamingId(item.id)
    try {
      await onRename(item, trimmed)
    } finally {
      setRenamingId(null)
    }
  }

  const handleRemove = async (id: string): Promise<void> => {
    if (deletingId) return
    if (editingId === id) setEditingId(null)
    setDeletingId(id)
    try {
      await onRemove(id)
    } finally {
      setDeletingId(null)
    }
  }

  const handleClearConfirm = () => {
    closeConfirmClear()
    void onClear()
  }

  return (
    <>
      <Tooltip
        label={items.length > 0 ? `${title}（${items.length} 条）` : title}
      >
        <TopbarActionButton
          active={open}
          drawerToggle
          aria-label={title}
          onClick={() => (open ? handleCloseDrawer() : openDrawer())}
        >
          <History size={16} strokeWidth={1.75} />
        </TopbarActionButton>
      </Tooltip>

      <Drawer
        opened={open}
        onClose={handleCloseDrawer}
        position="right"
        size={480}
        title={
          <Group gap="xs">
            <Text fw={600} fz="md">
              {title}
            </Text>
            <Text fz="xs" fw={500} c="dimmed" className="tabular">
              {items.length} / {limit}
            </Text>
          </Group>
        }
        classNames={{
          content: classes.drawerContent,
          body: classes.drawerBody,
        }}
      >
        <Collapse
          expanded={Boolean(error)}
          keepMounted={false}
          transitionDuration={160}
        >
          {error ? (
            <Alert
              color="red"
              variant="light"
              py="xs"
              mb="sm"
              icon={<TriangleAlert size={14} strokeWidth={1.75} />}
            >
              <Text fz="xs">{error}</Text>
            </Alert>
          ) : null}
        </Collapse>

        <Box
          key={loading ? 'loading' : items.length === 0 ? 'empty' : 'list'}
          className="app-fade-enter"
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {loading ? (
            <Group justify="center" gap="xs" py="xl">
              <Loader size="xs" />
              <Text fz="xs" c="dimmed">
                正在读取历史记录…
              </Text>
            </Group>
          ) : null}

          {!loading && items.length === 0 ? (
            <Center style={{ flex: 1, minHeight: 0 }} py="xl" px="md">
              <EmptyState
                size="sm"
                withIndicatorBackground
                icon={<History strokeWidth={1.5} />}
                title="还没有历史记录"
                description={emptyDescription}
              />
            </Center>
          ) : null}

          {!loading && items.length > 0 ? (
            <Box className={classes.list}>
              <ScrollArea scrollbarSize={6} style={{ flex: 1, minHeight: 0 }}>
                {items.map((item) => {
                  const restoring = restoringId === item.id
                  const deleting = deletingId === item.id
                  const renaming = renamingId === item.id
                  const editing = editingId === item.id
                  const busy = restoring || deleting || renaming
                  const isActive = item.id === activeId
                  const restoreDisabled = Boolean(disabledReason) || busy

                  return (
                    <Box
                      key={item.id}
                      className={classes.row}
                      data-active={isActive || undefined}
                    >
                      {editing ? (
                        <Stack gap={4} style={{ flex: '1 1 0', minWidth: 0 }}>
                          <HistoryRenameInput
                            initialValue={item.name ?? ''}
                            placeholder={getRenamePlaceholder(item)}
                            disabled={renaming}
                            onCommit={(next) =>
                              void handleRenameCommit(item, next)
                            }
                            onCancel={() => setEditingId(null)}
                          />
                          {renderEditSubtitle(item)}
                        </Stack>
                      ) : (
                        <Tooltip
                          label={disabledReason}
                          disabled={!disabledReason}
                        >
                          <UnstyledButton
                            type="button"
                            className={classes.trigger}
                            disabled={busy && !disabledReason}
                            aria-disabled={restoreDisabled || undefined}
                            onClick={(event) => {
                              if (restoreDisabled) {
                                event.preventDefault()
                                return
                              }
                              void handleRestore(item)
                            }}
                          >
                            {renderItemContent(item)}
                          </UnstyledButton>
                        </Tooltip>
                      )}

                      <Group gap={2} wrap="nowrap" style={{ flexShrink: 0 }}>
                        <Tooltip label="重命名">
                          <ActionIcon
                            variant="subtle"
                            color="gray"
                            size="sm"
                            disabled={busy || editing}
                            loading={renaming}
                            onClick={() => setEditingId(item.id)}
                            aria-label="重命名这条记录"
                          >
                            <Pencil size={14} strokeWidth={1.75} />
                          </ActionIcon>
                        </Tooltip>

                        <Tooltip label="删除这条记录">
                          <ActionIcon
                            variant="subtle"
                            color="gray"
                            size="sm"
                            disabled={busy}
                            loading={deleting}
                            onClick={() => void handleRemove(item.id)}
                            aria-label="删除这条记录"
                          >
                            <Trash2 size={14} strokeWidth={1.75} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    </Box>
                  )
                })}
              </ScrollArea>
            </Box>
          ) : null}
        </Box>

        <Box className={classes.footer}>
          {items.length > 0 ? (
            <Button
              type="button"
              variant="light"
              color="red"
              size="xs"
              leftSection={<Trash2 size={14} strokeWidth={1.75} />}
              onClick={openConfirmClear}
            >
              {clearButtonLabel}
            </Button>
          ) : (
            <Box />
          )}

          <Button
            type="button"
            variant="light"
            color="gray"
            size="xs"
            onClick={handleCloseDrawer}
          >
            关闭
          </Button>
        </Box>
      </Drawer>

      <ConfirmModal
        opened={confirmClear}
        onClose={closeConfirmClear}
        onConfirm={handleClearConfirm}
        title={clearConfirmTitle}
        description={clearConfirmDescription}
        confirmLabel="确认清空"
        confirmColor="red"
      />
    </>
  )
}
