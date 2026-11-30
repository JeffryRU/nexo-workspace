import {
  type Accessor,
  createContext,
  createSignal,
  onCleanup,
  onMount,
  useContext,
} from 'solid-js'

/**
 * Altura (px) del panel del agente por debajo de la cual pasa al modo compacto: con ella el diseño normal (franjas,
 * fichas y tarjetas) deja menos de unas 10 líneas de conversación. `agent.css` usa el mismo valor en su
 * `@container agent (max-height: …)`; una prueba comprueba que coinciden.
 */
export const COMPACT_MAX_HEIGHT = 420

/** Líneas que puede crecer el campo de texto: más en el modo normal, menos en el compacto. */
export const COMPOSER_MAX_ROWS = 8
export const COMPOSER_MAX_ROWS_COMPACT = 4

/** ¿Está el panel en modo compacto? Lo provee `AgentPanel`; fuera de él (historial, pruebas) es «no». */
export const CompactContext = createContext<Accessor<boolean>>(() => false)
export const useCompact = (): Accessor<boolean> => useContext(CompactContext)

/** Navegación entre lo pendiente de un panel: las tarjetas la usan para mostrar «1 de N» y «Ir al siguiente». */
export type PendingNav = {
  ids: Accessor<readonly string[]>
  go: (step: 1 | -1) => void
}
export const PendingNavContext = createContext<PendingNav>()

/** Posición (1…N) de un bloque entre los pendientes y su total; `undefined` si no hay más de uno. */
export function pendingPosition(
  ids: readonly string[],
  id: string,
): { index: number; count: number } | undefined {
  const at = ids.indexOf(id)
  if (at < 0 || ids.length < 2) return undefined
  return { index: at + 1, count: ids.length }
}

/**
 * Sigue la altura de un elemento y dice si es menor o igual que `max`. Un panel oculto (altura 0) no cambia nada,
 * así que al volver a mostrarse conserva su modo. Sin `ResizeObserver` (pruebas) siempre es «no».
 */
export function createCompact(
  element: () => HTMLElement | undefined,
  max = COMPACT_MAX_HEIGHT,
): Accessor<boolean> {
  const [compact, setCompact] = createSignal(false)
  onMount(() => {
    const el = element()
    if (el === undefined || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const height = entries[entries.length - 1]?.contentRect.height ?? 0
      if (height > 0) setCompact(height <= max)
    })
    observer.observe(el)
    onCleanup(() => observer.disconnect())
  })
  return compact
}
