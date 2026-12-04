import type { ReactNode } from 'react'
import { Button, Group, Modal, Text } from '@mantine/core'
import type { MantineColor } from '@mantine/core'

export interface ConfirmModalProps {
  opened: boolean
  onClose: () => void
  onConfirm: () => void
  title: ReactNode
  description: ReactNode
  confirmLabel: string
  cancelLabel?: string
  confirmColor?: MantineColor
  loading?: boolean
}

/**
 * 统一二次确认弹窗（基于 Mantine Modal，默认居中与 sm 宽度来自 theme.ts）。
 */
export const ConfirmModal = ({
  opened,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  cancelLabel = '取消',
  confirmColor,
  loading = false,
}: ConfirmModalProps) => (
  <Modal opened={opened} onClose={onClose} title={title} size="sm">
    <Text fz="sm" c="dimmed">
      {description}
    </Text>
    <Group justify="flex-end" gap="xs" mt="md">
      <Button
        type="button"
        variant="light"
        color="gray"
        disabled={loading}
        onClick={onClose}
      >
        {cancelLabel}
      </Button>
      <Button
        type="button"
        color={confirmColor}
        loading={loading}
        onClick={onConfirm}
      >
        {confirmLabel}
      </Button>
    </Group>
  </Modal>
)
