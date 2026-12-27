import type { TabState, WorkspaceState } from '../state/model.ts'

/** Dónde se muestra una pestaña en la ventana de agentes. */
export type Zone = 'stage' | 'terminal'

/**
 * Una pestaña que solo tiene terminales va al cajón; con un agente o un visor, a la zona principal. `undefined` mientras
 * solo se conoce su resumen (aún no llegó su `layout.changed`): no se pinta en ningún sitio, en vez de parpadear.
 */
export function zoneOf(tab: Pick<TabState, 'panes'>): Zone | undefined {
  if (tab.panes.length === 0) return undefined
  return tab.panes.every((p) => p.kind === 'terminal') ? 'terminal' : 'stage'
}

/** Pestaña que muestra una zona: la primera de las `candidates` que siga en ella o, si ninguna, la primera de la zona. */
export function pickTab(
  workspace: Pick<WorkspaceState, 'tabs'>,
  zone: Zone,
  candidates: readonly (string | undefined)[],
): TabState | undefined {
  const tabs = workspace.tabs.filter((t) => zoneOf(t) === zone)
  for (const id of candidates) {
    const found = id === undefined ? undefined : tabs.find((t) => t.id === id)
    if (found !== undefined) return found
  }
  return tabs[0]
}
