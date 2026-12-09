import { cleanup } from '@solidjs/testing-library'
import { afterEach, beforeAll } from 'vitest'
import { DIALOG_NAMES, loadDialog } from './ui/lazy-dialogs.tsx'
import { loadPanels } from './ui/lazy-panels.tsx'

// Sin `globals`, testing-library no se limpia solo: desmontar tras cada prueba evita fugas entre ellas.
afterEach(() => cleanup())

// Los diálogos son módulos diferidos: se descargan antes de las pruebas para que abrirlos sea síncrono, como tras la
// precarga en reposo de la aplicación. La descarga misma se prueba en ui/lazy-loading.test.tsx.
beforeAll(async () => {
  await Promise.all([...DIALOG_NAMES.map((name) => loadDialog(name)), loadPanels()])
})
