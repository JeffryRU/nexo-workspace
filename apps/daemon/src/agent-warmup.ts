import type { PaneId } from '@nexo/contracts'
import {
  type AgentProviderPort,
  type EventBusPort,
  type LoggerPort,
  SnapshotService,
  type Unsubscribe,
} from '@nexo/core'

export type PaneLookup = {
  paneContext(
    paneId: PaneId,
  ): { pane: { kind: string; agentSessionId?: unknown }; cwd?: string } | undefined
}

const MAX_TRACKED = 4096

/**
 * Precalienta el proveedor cuando aparece un panel `agent` sin sesión: así el primer mensaje no espera al
 * arranque del proceso. Es silencioso y de mejor esfuerzo (un fallo solo se registra). Cada panel se
 * precalienta una vez. Solo toca el proveedor por omisión (el primero).
 */
export function watchAgentPanes(deps: {
  bus: EventBusPort
  panes: PaneLookup
  provider: AgentProviderPort | undefined
  logger: LoggerPort
  /** Carpeta de los paneles cuyo espacio no tiene una (la predeterminada de los ajustes). */
  defaultCwd?: () => string | undefined
}): Unsubscribe {
  const { provider } = deps
  if (provider?.warmUp === undefined) return () => {}
  const warm = provider.warmUp.bind(provider)
  const seen = new Set<PaneId>()
  return deps.bus.subscribe((event) => {
    if (event.event !== 'layout.changed') return
    for (const pane of event.data.panes) {
      if (pane.kind !== 'agent' || pane.agentSessionId !== undefined || seen.has(pane.id)) continue
      const context = deps.panes.paneContext(pane.id)
      if (context === undefined) continue
      const cwd = context.cwd ?? deps.defaultCwd?.()
      if (cwd === undefined) continue
      if (seen.size >= MAX_TRACKED) seen.clear()
      seen.add(pane.id)
      warm({ cwd }).catch((error: unknown) =>
        deps.logger.debug('precalentamiento del agente fallido', { provider: provider.id, error }),
      )
    }
  })
}

/** Carpetas distintas que se precalientan al abrir la interfaz: igual que el tope de procesos del proveedor. */
export const MAX_LOAD_WARM = 4

/** Lo que hace falta del diseño para saber qué espacios tienen pestañas de agente. */
export type WorkspaceSource = {
  snapshot(): readonly {
    cwd?: string | undefined
    activeTabId?: string | undefined
    tabs: readonly {
      id: string
      panes: readonly { kind: string; agentSessionId?: unknown }[]
    }[]
  }[]
}

/**
 * Al abrirse la interfaz (cada `snapshot`), precalienta el proveedor por carpeta para los espacios que ya tienen un
 * panel de agente sin sesión, empezando por los que lo muestran en la pestaña activa. Así el primer mensaje no
 * espera al arranque del proceso. Es de mejor esfuerzo y está acotado: como mucho `MAX_LOAD_WARM` carpetas por
 * llamada (el proveedor aplica además su propio tope y TTL) y nada si no hay proveedor con `warmUp`.
 */
export function createWorkspaceWarmer(deps: {
  layout: WorkspaceSource
  provider: AgentProviderPort | undefined
  logger: LoggerPort
  defaultCwd?: () => string | undefined
}): () => void {
  const { provider } = deps
  if (provider?.warmUp === undefined) return () => {}
  const warm = provider.warmUp.bind(provider)
  return () => {
    const active = new Set<string>()
    const others = new Set<string>()
    for (const w of deps.layout.snapshot()) {
      const cwd = w.cwd ?? deps.defaultCwd?.()
      if (cwd === undefined) continue
      for (const tab of w.tabs) {
        if (!tab.panes.some((p) => p.kind === 'agent' && p.agentSessionId === undefined)) continue
        if (tab.id === w.activeTabId) active.add(cwd)
        else others.add(cwd)
      }
    }
    const order = [...active, ...[...others].filter((c) => !active.has(c))]
    for (const cwd of order.slice(0, MAX_LOAD_WARM)) {
      warm({ cwd }).catch((error: unknown) =>
        deps.logger.debug('precalentamiento del agente fallido', { provider: provider.id, error }),
      )
    }
  }
}

/** `SnapshotService` que dispara el precalentamiento cuando una interfaz lee el estado al abrirse. */
export class WarmingSnapshotService extends SnapshotService {
  readonly #onLoad: () => void

  constructor(deps: ConstructorParameters<typeof SnapshotService>[0], onLoad: () => void) {
    super(deps)
    this.#onLoad = onLoad
  }

  override snapshot(): ReturnType<SnapshotService['snapshot']> {
    try {
      this.#onLoad()
    } catch {
      // el precalentamiento nunca debe romper la lectura del estado
    }
    return super.snapshot()
  }
}
