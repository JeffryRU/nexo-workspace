import { lazy } from 'solid-js'
import type { AgentPanel as AgentPanelComponent } from '../agent/AgentPanel.tsx'
import type { Markdown as MarkdownComponent } from '../agent/markdown.tsx'
import type { PendingCard as PendingCardComponent } from '../agent/PendingCard.tsx'

/**
 * El panel de agente (redactor, bloques, lista virtual) y el analizador de Markdown (`marked`) son módulos aparte: no
 * pesan en el arranque de quien solo usa terminales. Se precargan en reposo (`preloadPanels`), como los diálogos, para
 * que abrir el primer agente o el primer Markdown no espere a la red.
 */
type Preloadable<T> = T & { preload: () => Promise<unknown> }

export const AgentPanel: Preloadable<typeof AgentPanelComponent> = lazy(() =>
  import('../agent/AgentPanel.tsx').then((m) => ({ default: m.AgentPanel })),
)
export const Markdown: Preloadable<typeof MarkdownComponent> = lazy(() =>
  import('../agent/markdown.tsx').then((m) => ({ default: m.Markdown })),
)
export const PendingCard: Preloadable<typeof PendingCardComponent> = lazy(() =>
  import('../agent/PendingCard.tsx').then((m) => ({ default: m.PendingCard })),
)

/** Descarga los paneles diferidos; una vez descargados, montarlos es síncrono. */
export function loadPanels(): Promise<unknown> {
  return Promise.all([AgentPanel.preload(), Markdown.preload(), PendingCard.preload()])
}

/** Empieza a descargarlos en reposo, sin propagar fallos (al montarlos se reintenta). */
export function preloadPanels(next: (cb: () => void) => void): void {
  next(() => {
    loadPanels().catch(() => {})
  })
}
