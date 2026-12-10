import process from 'node:process'
import solid from 'vite-plugin-solid'
import { defineConfig } from 'vitest/config'

// El mismo factor que en el vitest.config.ts de la raíz (ver AGENTS.md): este proyecto tiene su propia
// configuración y, sin leerlo, NEXO_TEST_TIMEOUT_SCALE no llegaba a las pruebas de la web.
const parsedScale = Number(process.env.NEXO_TEST_TIMEOUT_SCALE ?? '1')
const scale = Number.isFinite(parsedScale) && parsedScale >= 1 ? Math.min(parsedScale, 20) : 1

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
    testTimeout: 15000 * scale,
    hookTimeout: 15000 * scale,
    server: {
      deps: { inline: [/solid-js/, /@solidjs\/testing-library/, /@tanstack\/solid-query/] },
    },
  },
})
