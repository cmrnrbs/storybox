import { join } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Birim testleri Electron olmadan çalışır.
  resolve: { alias: { electron: join(import.meta.dirname, 'tests/electron-stub.ts') } }
})
