import { TriangleAlert } from 'lucide-react'
import { Button, Group, Modal, Stack, Text, ThemeIcon } from '@mantine/core'

import { useNetworkGuardStore } from './networkGuardStore'

export const NetworkGuardModal = () => {
  const opened = useNetworkGuardStore((state) => state.opened)
  const title = useNetworkGuardStore((state) => state.title)
  const message = useNetworkGuardStore((state) => state.message)
  const close = useNetworkGuardStore((state) => state.close)

  return (
    <Modal
      opened={opened}
      onClose={close}
      centered
      size="sm"
      title={
        <Group gap="xs" wrap="nowrap">
          <ThemeIcon color="yellow" variant="light" size="sm" radius="xl">
            <TriangleAlert size={14} strokeWidth={1.75} />
          </ThemeIcon>
          <Text fw={600} fz="sm">
            {title}
          </Text>
        </Group>
      }
    >
      <Stack gap="md">
        <Text fz="sm" lh={1.6}>
          {message}
        </Text>
        <Group justify="flex-end">
          <Button type="button" size="xs" onClick={close}>
            知道了
          </Button>
        </Group>
      </Stack>
    </Modal>
  )
}
