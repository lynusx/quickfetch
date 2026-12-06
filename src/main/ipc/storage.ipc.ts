import type { StorageCleanupMode } from '../../shared/ipc'
import { cleanupStorageAndRelaunch, getStorageUsage } from '../services/storage'
import { handle } from './handle'

export const registerStorageIpc = (): void => {
  handle('getStorageUsage', () => getStorageUsage())

  handle('cleanupStorageAndRelaunch', (_event, mode: StorageCleanupMode) =>
    cleanupStorageAndRelaunch(mode),
  )
}
