import {
  LIMITS,
  type MethodName,
  type MethodParams,
  type MethodResult,
  type PaneId,
  type SplitDirection,
  type TabId,
  type TerminalId,
  type WorkspaceId,
} from '@nexo/contracts'
import { es, format } from '../i18n/es.ts'
import { measureTabSwitch } from '../perf.ts'
import { type AppStore, activeTabOf, findPaneTab, findWorkspace } from './store.ts'
import type { UiState } from './ui.ts'

export type CallClient = {
  call<M extends MethodName>(method: M, params: MethodParams<M>): Promise<MethodResult<M>>
}

/** Texto apto para un nombre: sin caracteres de control, recortado y con tope; `undefined` si queda vacío. */
export function cleanName(text: string): string | undefined {
  let out = ''
  for (const ch of text) {
    const c = ch.codePointAt(0) as number
    out += c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 ? ' ' : ch
  }
  out = out.replace(/\s+/g, ' ').trim()
  if (out.length > LIMITS.maxTitleLength) out = out.slice(0, LIMITS.maxTitleLength).trim()
  return out === '' ? undefined : out
}

/** Trozos de como máximo `maxChars` unidades UTF-16 sin partir un par sustituto. */
export function chunkText(data: string, maxChars: number): string[] {
  if (data.length <= maxChars) return data === '' ? [] : [data]
  const out: string[] = []
  let i = 0
  while (i < data.length) {
    let end = Math.min(i + maxChars, data.length)
    const code = data.charCodeAt(end - 1)
    if (end < data.length && code >= 0xd800 && code <= 0xdbff) end--
    out.push(data.slice(i, end))
    i = end
  }
  return out
}

/** `terminal.write` admite 64 KiB UTF-8: 16 000 unidades UTF-16 caben siempre (≤ 4 bytes cada par). */
const WRITE_CHUNK_CHARS = 16_000

/** Agentes que se detendrían al cerrar estos paneles (trabajando o esperando respuesta). */
export function activeAgentCount(
  panes: readonly { kind?: string | undefined; attention?: string | undefined }[],
): number {
  return panes.filter(
    (p) => p.kind === 'agent' && (p.attention === 'working' || p.attention === 'needs-input'),
  ).length
}

const terminalCount = (panes: readonly { kind?: string | undefined }[]): number =>
  panes.filter((p) => p.kind === 'terminal').length

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export type Actions = ReturnType<typeof createActions>

/** Órdenes del usuario hacia el daemon. Todas pasan por `@nexo/client`, que valida con zod. */
export function createActions(deps: {
  client: () => CallClient | undefined
  store: AppStore
  ui: UiState
}) {
  const { store, ui } = deps
  const spawning = new Set<string>()

  /**
   * `quietMissing`: un `NOT_FOUND` (la terminal ya no existe) no es un error para el usuario.
   * `quietIf`: otros fallos esperados que tampoco se avisan.
   */
  async function run<T>(
    fn: (c: CallClient) => Promise<T>,
    options: { quietMissing?: boolean; quietIf?: (code: unknown) => boolean } = {},
  ): Promise<T | undefined> {
    const client = deps.client()
    if (client === undefined) return undefined
    try {
      return await fn(client)
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (options.quietMissing === true && code === 'NOT_FOUND') return undefined
      if (options.quietIf?.(code) === true) return undefined
      const message = error instanceof Error ? error.message : String(error)
      ui.showError(format(es.errors.generic, { message }))
      return undefined
    }
  }

  /**
   * Cerrar un panel de agente que trabaja o espera respuesta lo detiene: se pregunta antes. Las terminales no
   * preguntan: el daemon no sabe si la shell tiene un proceso hijo vivo y no se inventa.
   */
  async function confirmClose(
    panes: readonly { kind?: string | undefined; attention?: string | undefined }[],
    message: string,
    /** Pregunta que se hace aunque no haya agentes en marcha (cerrar con `Supr`). */
    otherwise?: { title: string; message: string },
  ): Promise<boolean> {
    const active = activeAgentCount(panes)
    if (active === 0) {
      if (otherwise === undefined) return true
      return ui.confirm({ ...otherwise, confirmLabel: es.closeConfirm.confirm })
    }
    return ui.confirm({
      title: es.closeConfirm.title,
      message: format(message, { count: active }),
      confirmLabel: es.closeConfirm.confirm,
    })
  }

  function currentWorkspaceId(): WorkspaceId | undefined {
    const s = store.snapshot()
    const chosen = findWorkspace(s, ui.activeWorkspaceId())
    return (chosen ?? s.workspaces[0])?.id
  }

  const actions = {
    currentWorkspaceId,

    async newWorkspace(): Promise<void> {
      const n = store.snapshot().workspaces.length + 1
      const created = await run((c) =>
        c.call('workspace.create', { name: `${es.sidebar.workspaceDefaultName} ${n}` }),
      )
      if (created === undefined) return
      ui.setActiveWorkspaceId(created.workspace.id)
      await run((c) => c.call('tab.create', { workspaceId: created.workspace.id }))
    },

    /**
     * Espacio nuevo con carpeta opcional, desde el formulario de la barra lateral. Devuelve el motivo del fallo (para
     * mostrarlo junto al campo, no en un aviso lejano) o `undefined` si se creó.
     */
    async newWorkspaceIn(cwd: string | undefined): Promise<string | undefined> {
      const client = deps.client()
      if (client === undefined) return es.status.offline
      const n = store.snapshot().workspaces.length + 1
      const name = `${es.sidebar.workspaceDefaultName} ${n}`
      let created: { workspace: { id: WorkspaceId } }
      try {
        created = await client.call('workspace.create', {
          name,
          ...(cwd === undefined ? {} : { cwd }),
        })
      } catch (error) {
        return errorText(error)
      }
      ui.setActiveWorkspaceId(created.workspace.id)
      await run((c) => c.call('tab.create', { workspaceId: created.workspace.id }))
      return undefined
    },

    /** Cambia (o quita, con `null`) la carpeta de un espacio. Devuelve el motivo del fallo o `undefined`. */
    async setWorkspaceCwd(
      workspaceId: WorkspaceId,
      cwd: string | null,
    ): Promise<string | undefined> {
      const client = deps.client()
      if (client === undefined) return es.status.offline
      try {
        await client.call('workspace.setCwd', { workspaceId, cwd })
        return undefined
      } catch (error) {
        return errorText(error)
      }
    },

    /** Primer arranque: un espacio nuevo cuya primera pestaña es un agente (sin dejar una terminal de más). */
    async newAgentWorkspace(): Promise<void> {
      const n = store.snapshot().workspaces.length + 1
      const created = await run((c) =>
        c.call('workspace.create', { name: `${es.sidebar.workspaceDefaultName} ${n}` }),
      )
      if (created === undefined) return
      ui.setActiveWorkspaceId(created.workspace.id)
      await actions.newAgentTab(created.workspace.id)
    },

    async renameWorkspace(workspaceId: WorkspaceId, name: string): Promise<void> {
      const clean = cleanName(name)
      if (clean === undefined) return
      await run((c) => c.call('workspace.rename', { workspaceId, name: clean }))
    },

    /**
     * Devuelve si se cerró (no se canceló la confirmación ni falló la llamada). `fromKeyboard` (`Supr`) pregunta
     * siempre: tras un clic el foco se queda en el nombre del espacio y una pulsación no puede llevarse sus terminales.
     */
    async closeWorkspace(
      workspaceId: WorkspaceId,
      options: { fromKeyboard?: boolean } = {},
    ): Promise<boolean> {
      const workspace = findWorkspace(store.snapshot(), workspaceId)
      const panes = workspace?.tabs.flatMap((t) => t.panes) ?? []
      const ask =
        options.fromKeyboard === true && workspace !== undefined
          ? {
              title: es.closeConfirm.keyWorkspaceTitle,
              message: format(es.closeConfirm.keyWorkspace, {
                name: workspace.name,
                tabs: workspace.tabs.length,
                count: terminalCount(panes),
              }),
            }
          : undefined
      if (!(await confirmClose(panes, es.closeConfirm.workspace, ask))) return false
      return (await run((c) => c.call('workspace.close', { workspaceId }))) !== undefined
    },

    async newTab(workspaceId: WorkspaceId | undefined = currentWorkspaceId()): Promise<void> {
      // Sin ningún espacio (primer arranque) la pestaña nueva crea también el espacio: los botones «+» y los atajos
      // que enseña la bienvenida no pueden quedarse sin hacer nada.
      if (workspaceId === undefined) return actions.newWorkspace()
      await run((c) => c.call('tab.create', { workspaceId }))
    },

    /** Pestaña nueva con un panel de agente (`tab.create` no admite `kind`: se divide y se cierra el panel inicial). */
    async newAgentTab(workspaceId: WorkspaceId | undefined = currentWorkspaceId()): Promise<void> {
      if (workspaceId === undefined) return actions.newAgentWorkspace()
      const created = await run((c) => c.call('tab.create', { workspaceId }))
      const initial = created?.tab.panes[0]
      if (initial === undefined) return
      const split = await run((c) =>
        c.call('pane.split', { paneId: initial.id, direction: 'row', kind: 'agent' }),
      )
      if (split === undefined) return
      await run((c) => c.call('pane.close', { paneId: initial.id }))
      await actions.focusPane(split.pane.id)
    },

    /** Divide un panel y deja un panel de agente al lado. */
    async splitAgent(paneId: PaneId, direction: SplitDirection): Promise<void> {
      const split = await run((c) => c.call('pane.split', { paneId, direction, kind: 'agent' }))
      if (split !== undefined) await actions.focusPane(split.pane.id)
    },

    async renameTab(tabId: TabId, title: string): Promise<void> {
      const clean = cleanName(title)
      if (clean === undefined) return
      await run((c) => c.call('tab.rename', { tabId, title: clean }))
    },

    /**
     * Devuelve si se cerró. `fromKeyboard` (`Supr` en la lista de pestañas) pregunta también si hay terminales y deja
     * el foco a quien llama: sigue en la lista, no salta al panel.
     */
    async closeTab(tabId: TabId, options: { fromKeyboard?: boolean } = {}): Promise<boolean> {
      const tab = store
        .snapshot()
        .workspaces.flatMap((w) => w.tabs)
        .find((t) => t.id === tabId)
      const panes = tab?.panes ?? []
      const terminals = terminalCount(panes)
      const ask =
        options.fromKeyboard === true && terminals > 0
          ? {
              title: es.closeConfirm.keyTabTitle,
              message: format(es.closeConfirm.keyTab, { count: terminals }),
            }
          : undefined
      if (!(await confirmClose(panes, es.closeConfirm.tab, ask))) return false
      const closed = (await run((c) => c.call('tab.close', { tabId }))) !== undefined
      if (options.fromKeyboard !== true) ui.refocusPaneIfLost()
      return closed
    },

    /** Cambio inmediato en local (con la marca `tab-switch`) y aviso al daemon. */
    async selectTab(workspaceId: WorkspaceId, tabId: TabId): Promise<void> {
      measureTabSwitch(() => {
        ui.setActiveWorkspaceId(workspaceId)
        store.setActiveTab(workspaceId, tabId)
      })
      await run((c) => c.call('tab.focus', { tabId }))
    },

    selectWorkspace(workspaceId: WorkspaceId): void {
      ui.setActiveWorkspaceId(workspaceId)
    },

    async focusPane(paneId: PaneId): Promise<void> {
      const found = findPaneTab(store.snapshot(), paneId)
      if (found === undefined || found.tab.focusedPaneId === paneId) return
      store.setFocusedPane(paneId)
      await run((c) => c.call('pane.focus', { paneId }))
    },

    /** Lleva al usuario a un panel: abre su espacio y su pestaña y lo enfoca (cualquiera que esté a la vista). */
    async revealPane(paneId: PaneId): Promise<void> {
      const found = findPaneTab(store.snapshot(), paneId)
      if (found === undefined) return
      const visible =
        currentWorkspaceId() === found.workspace.id &&
        activeTabOf(found.workspace)?.id === found.tab.id
      const switching = visible ? undefined : actions.selectTab(found.workspace.id, found.tab.id)
      await actions.focusPane(paneId)
      await switching
    },

    async splitPane(paneId: PaneId, direction: SplitDirection): Promise<void> {
      await run((c) => c.call('pane.split', { paneId, direction }))
    },

    async closePane(paneId: PaneId): Promise<void> {
      const found = findPaneTab(store.snapshot(), paneId)
      const pane = found?.tab.panes.find((p) => p.id === paneId)
      if (!(await confirmClose(pane === undefined ? [] : [pane], es.closeConfirm.pane))) return
      await run((c) => c.call('pane.close', { paneId }))
      ui.refocusPaneIfLost()
    },

    /** Mueve el divisor entre los hijos `index` e `index + 1` del split en `path` (delta > 0 agranda el primero). */
    async resizeDivider(
      tabId: TabId,
      path: readonly number[],
      index: number,
      delta: number,
    ): Promise<void> {
      if (!Number.isFinite(delta) || delta === 0) return
      await run((c) =>
        c.call('pane.resize', {
          tabId,
          path: [...path],
          index,
          delta: Math.max(-1, Math.min(1, delta)),
        }),
      )
    },

    /**
     * Muestra `path` en un visor: el propio panel si es un visor, si no el primer visor de la pestaña y, si no hay
     * ninguno, divide el panel de origen a la derecha con uno nuevo. El daemon valida la ruta al leerla.
     */
    async openInViewer(fromPaneId: PaneId, path: string): Promise<void> {
      if (path === '' || path.length > LIMITS.maxPathLength) return
      const found = findPaneTab(store.state, fromPaneId)
      if (found === undefined) return
      const own = found.tab.panes.find((p) => p.id === fromPaneId)
      const target = own?.kind === 'viewer' ? own : found.tab.panes.find((p) => p.kind === 'viewer')
      if (target !== undefined) {
        await run((c) => c.call('viewer.open', { paneId: target.id, path }))
        await actions.focusPane(target.id)
        return
      }
      const split = await run((c) =>
        c.call('pane.split', { paneId: fromPaneId, direction: 'row', kind: 'viewer', path }),
      )
      if (split !== undefined) await actions.focusPane(split.pane.id)
    },

    /** Abre `path` en el visor de la pestaña activa (desde el panel con foco). Sin pestaña activa, no hace nada. */
    async openInViewerHere(path: string): Promise<void> {
      const s = store.snapshot()
      const workspace = findWorkspace(s, ui.activeWorkspaceId()) ?? s.workspaces[0]
      const paneId = workspace === undefined ? undefined : activeTabOf(workspace)?.focusedPaneId
      if (paneId == null) return
      await actions.openInViewer(paneId, path)
    },

    /**
     * Reanuda una sesión del historial en una pestaña nueva con un panel de agente (`agent.create { resume }`).
     * `true` si el daemon creó la sesión; si falla, el aviso lo da `run` y la pestaña queda con el panel de inicio.
     */
    async resumeInNewTab(
      session: { provider: string; sessionId: string; cwd?: string | undefined },
      workspaceId: WorkspaceId | undefined = currentWorkspaceId(),
    ): Promise<boolean> {
      if (workspaceId === undefined) return false
      const created = await run((c) => c.call('tab.create', { workspaceId }))
      const initial = created?.tab.panes[0]
      if (initial === undefined) return false
      const split = await run((c) =>
        c.call('pane.split', { paneId: initial.id, direction: 'row', kind: 'agent' }),
      )
      if (split === undefined) return false
      await run((c) => c.call('pane.close', { paneId: initial.id }))
      const resumed = await run((c) =>
        c.call('agent.create', {
          paneId: split.pane.id,
          provider: session.provider,
          resume: session.sessionId,
          ...(session.cwd === undefined || session.cwd === '' ? {} : { cwd: session.cwd }),
        }),
      )
      await actions.focusPane(split.pane.id)
      return resumed !== undefined
    },

    async swapPanes(paneId: PaneId, otherPaneId: PaneId): Promise<void> {
      if (paneId === otherPaneId) return
      await run((c) => c.call('pane.swap', { paneId, otherPaneId }))
    },

    /** Crea la terminal del panel (una sola vez a la vez por panel). */
    async spawn(paneId: PaneId, cols: number, rows: number): Promise<void> {
      if (spawning.has(paneId)) return
      spawning.add(paneId)
      try {
        await run((c) => c.call('terminal.spawn', { paneId, cols, rows }), {
          quietMissing: true,
          // Si el panel se cerró mientras arrancaba su terminal (el daemon responde CONFLICT), el
          // usuario lo cerró a propósito: no hay nada que avisar.
          quietIf: (code) =>
            code === 'CONFLICT' && findPaneTab(store.snapshot(), paneId) === undefined,
        })
      } finally {
        spawning.delete(paneId)
      }
    },

    async write(terminalId: TerminalId, data: string): Promise<void> {
      for (const part of chunkText(data, WRITE_CHUNK_CHARS)) {
        // CONFLICT: la terminal acaba de terminar (el aviso ya sale en la propia terminal).
        await run((c) => c.call('terminal.write', { terminalId, data: part }), {
          quietMissing: true,
          quietIf: (code) => code === 'CONFLICT',
        })
      }
    },

    async resizeTerminal(terminalId: TerminalId, cols: number, rows: number): Promise<void> {
      await run((c) => c.call('terminal.resize', { terminalId, cols, rows }), {
        quietMissing: true,
        quietIf: (code) => code === 'CONFLICT',
      })
    },
  }
  return actions
}
