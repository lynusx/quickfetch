import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const fromRoot = (relPath: string) =>
  fileURLToPath(new URL(relPath, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      electron: fromRoot('./tests/stubs/electron.ts'),
      '@': fromRoot('./src/renderer'),
      '@shared': fromRoot('./src/shared'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
})
