import { performance as nodePerformance } from 'node:perf_hooks'
import { cleanup } from '@solidjs/testing-library'
import { afterEach, beforeAll } from 'vitest'
import { DIALOG_NAMES, loadDialog } from './ui/lazy-dialogs.tsx'

// Con `pool: 'vmThreads'` cada archivo corre en su propio contexto, y el `performance` de jsdom no trae la línea de
// tiempo (`mark`, `measure`, `getEntriesByName`) que sí tienen los navegadores y que la medición de pestañas usa.
if (typeof globalThis.performance?.getEntriesByName !== 'function') {
  Object.defineProperty(globalThis, 'performance', {
    value: nodePerformance,
    configurable: true,
    writable: true,
  })
}

// Sin `globals`, testing-library no se limpia solo: desmontar tras cada prueba evita fugas entre ellas.
afterEach(() => cleanup())

// Los diálogos son módulos diferidos: se descargan antes de las pruebas para que abrirlos sea síncrono, como tras la
// precarga en reposo de la aplicación. La descarga misma se prueba en ui/lazy-loading.test.tsx.
beforeAll(async () => {
  await Promise.all(DIALOG_NAMES.map((name) => loadDialog(name)))
})
