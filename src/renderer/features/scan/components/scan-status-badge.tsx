import { Badge } from '@mantine/core'
import type { MantineSize } from '@mantine/core'
import type { ScanTaskStatus } from '@shared/ipc'
import { SCAN_STATUS_META } from './scanStatus'

export const ScanStatusBadge = ({
  status,
  size = 'sm',
}: {
  status: ScanTaskStatus
  size?: MantineSize
}) => {
  const meta = SCAN_STATUS_META[status]

  return (
    <Badge color={meta.color} variant={meta.variant} size={size}>
      {meta.label}
    </Badge>
  )
}
