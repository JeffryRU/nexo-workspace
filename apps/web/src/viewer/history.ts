import { createEffect, createSignal } from 'solid-js'

/** Archivos que recuerda la pila «Atrás» de cada visor; los más antiguos se olvidan. */
export const VIEWER_HISTORY_MAX = 50

/**
 * Pila «Atrás» de cada visor (en el cliente: el daemon solo sabe qué archivo muestra ahora). Cada cambio de archivo
 * apila el anterior, venga de un enlace, de un agente o de la terminal; volver atrás no apila nada. Vive en el modelo
 * de la aplicación y no en el componente, para que no se pierda si el panel se vuelve a montar al mover la rejilla.
 */
export function createViewerHistory(max = VIEWER_HISTORY_MAX) {
  const stacks = new Map<string, string[]>()
  /** Ruta a la que se está volviendo en cada visor: su llegada no se apila. */
  const returning = new Map<string, string>()
  const [version, setVersion] = createSignal(0)
  const changed = () => setVersion((v) => v + 1)

  return {
    /** El visor `paneId` pasó de `from` a `to`. */
    record(paneId: string, from: string | undefined, to: string | undefined): void {
      if (from === to) return
      if (to !== undefined && returning.get(paneId) === to) {
        returning.delete(paneId)
        return
      }
      returning.delete(paneId)
      if (from === undefined) return
      const stack = stacks.get(paneId) ?? []
      if (stack[stack.length - 1] !== from) stack.push(from)
      if (stack.length > max) stack.splice(0, stack.length - max)
      stacks.set(paneId, stack)
      changed()
    },

    canGoBack(paneId: string): boolean {
      version()
      return (stacks.get(paneId)?.length ?? 0) > 0
    },

    /** Saca el archivo anterior (o `undefined`); su llegada no se apilará. */
    back(paneId: string): string | undefined {
      const stack = stacks.get(paneId)
      const previous = stack?.pop()
      if (previous === undefined) return undefined
      returning.set(paneId, previous)
      changed()
      return previous
    },

    /** Si volver atrás falló, el archivo vuelve a la pila. */
    restore(paneId: string, path: string): void {
      if (returning.get(paneId) !== path) return
      returning.delete(paneId)
      const stack = stacks.get(paneId) ?? []
      stack.push(path)
      stacks.set(paneId, stack)
      changed()
    },

    forget(paneId: string): void {
      stacks.delete(paneId)
      returning.delete(paneId)
      changed()
    },
  }
}

export type ViewerHistory = ReturnType<typeof createViewerHistory>

type PaneLike = { id: string; kind?: string; viewerPath?: string | undefined }
type WorkspaceLike = { tabs: readonly { panes: readonly PaneLike[] }[] }

/** Visores del estado: `id → archivo que muestra`. */
export function viewerPaths(workspaces: readonly WorkspaceLike[]): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>()
  for (const w of workspaces)
    for (const t of w.tabs)
      for (const p of t.panes) if (p.kind === 'viewer') out.set(p.id, p.viewerPath)
  return out
}

/**
 * Sigue el archivo de cada visor en el estado (venga el cambio de donde venga, aunque el panel no esté montado) y lo
 * apunta en la pila; un visor cerrado se olvida.
 */
export function useViewerHistoryTracking(
  history: ViewerHistory,
  workspaces: () => readonly WorkspaceLike[],
): void {
  let last = new Map<string, string | undefined>()
  createEffect(() => {
    const now = viewerPaths(workspaces())
    for (const [id, path] of now) if (last.has(id)) history.record(id, last.get(id), path)
    for (const id of last.keys()) if (!now.has(id)) history.forget(id)
    last = now
  })
}
