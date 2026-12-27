import { type Component, lazy } from 'solid-js'

/**
 * Los diálogos (historial, memoria, mascotas, ajustes, ayuda, «Ir a») son módulos aparte que se descargan al abrirlos. Para que el
 * primer uso no se note se precargan en reposo (`preloadDialogs`) y al apuntar o enfocar su botón (`preload`).
 */
export type DialogName = 'history' | 'memory' | 'companion' | 'settings' | 'help' | 'goto'

const loaders = {
  history: () => import('../history/HistoryDialog.tsx').then((m) => ({ default: m.HistoryDialog })),
  memory: () => import('../memory/MemoryDialog.tsx').then((m) => ({ default: m.MemoryDialog })),
  companion: () =>
    import('../companion/CompanionDialog.tsx').then((m) => ({ default: m.CompanionDialog })),
  settings: () =>
    import('../settings/SettingsDialog.tsx').then((m) => ({ default: m.SettingsDialog })),
  help: () => import('./HelpDialog.tsx').then((m) => ({ default: m.HelpDialog })),
  goto: () => import('../window/GoToDialog.tsx').then((m) => ({ default: m.GoToDialog })),
} satisfies Record<DialogName, () => Promise<{ default: Component }>>

export const HistoryDialog = lazy(loaders.history)
export const MemoryDialog = lazy(loaders.memory)
export const CompanionDialog = lazy(loaders.companion)
export const SettingsDialog = lazy(loaders.settings)
export const HelpDialog = lazy(loaders.help)
export const GoToDialog = lazy(loaders.goto)

const components = {
  history: HistoryDialog,
  memory: MemoryDialog,
  companion: CompanionDialog,
  settings: SettingsDialog,
  help: HelpDialog,
  goto: GoToDialog,
} satisfies Record<DialogName, { preload: () => Promise<unknown> }>

/**
 * Descarga un diálogo. Una vez descargado, abrirlo es síncrono. Si falla, devuelve el error (al abrirlo se reintenta).
 */
export function loadDialog(name: DialogName): Promise<unknown> {
  return components[name].preload()
}

/** Empieza a descargar un diálogo sin esperar; un fallo no se propaga. */
export function preload(name: DialogName): void {
  loadDialog(name).catch(() => {})
}

export const DIALOG_NAMES: readonly DialogName[] = [
  'history',
  'memory',
  'companion',
  'settings',
  'help',
  'goto',
]

/** Descarga todos los diálogos de uno en uno, cediendo el hilo entre cada uno. */
export function preloadDialogs(next: (cb: () => void) => void): void {
  const queue = [...DIALOG_NAMES]
  const step = () => {
    const name = queue.shift()
    if (name === undefined) return
    preload(name)
    next(step)
  }
  next(step)
}
