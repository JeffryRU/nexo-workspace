import solid from 'vite-plugin-solid'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [solid()],
  resolve: { conditions: ['browser'] },
  test: {
    name: 'web',
    environment: 'jsdom',
    // Un jsdom por worker y no por archivo (antes ~40 % del tiempo de la suite web), sin perder el aislamiento
    // entre archivos: cada uno corre en su propio contexto de VM.
    pool: 'vmThreads',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test-setup.ts'],
    testTimeout: 15000,
    hookTimeout: 15000,
    server: {
      deps: { inline: [/solid-js/, /@solidjs\/testing-library/, /@tanstack\/solid-query/] },
    },
  },
})
