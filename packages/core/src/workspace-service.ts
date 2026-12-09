import type { MethodParams, MethodResult, PaneId } from '@nexo/contracts'
import { type DirectoryCheck, requireFolder } from './folder-rules.ts'
import type { LayoutService } from './layout-service.ts'
import type { TerminalService } from './terminal-service.ts'

/** Lo que `WorkspaceService` necesita del servicio de agentes: cerrar la sesión de un panel que se cierra. */
export interface AgentPaneCloser {
  closePane(paneId: PaneId): void
}

export type WorkspaceServiceDeps = {
  layout: LayoutService
  terminals: TerminalService
  /** Sin él (daemon sin proveedores) no hay sesiones de agente que cerrar. */
  agents?: AgentPaneCloser
  /**
   * Comprueba que la carpeta de un espacio sea un directorio (la da el daemon). Con ella, `workspace.create` y
   * `workspace.setCwd` exigen una carpeta absoluta y existente; sin ella (pruebas de core) no se comprueba.
   */
  isDirectory?: DirectoryCheck
}

/**
 * Casos de uso `workspace.*`, `tab.*` y `pane.*`. Envuelve a `LayoutService` (dueño del estado)
 * para que cerrar un panel, una pestaña o un espacio mate también sus terminales: nunca quedan
 * terminales sin panel.
 */
export class WorkspaceService {
  readonly #layout: LayoutService
  readonly #terminals: TerminalService
  readonly #agents: AgentPaneCloser | undefined
  readonly #isDirectory: DirectoryCheck | undefined

  constructor(deps: WorkspaceServiceDeps) {
    this.#layout = deps.layout
    this.#terminals = deps.terminals
    this.#agents = deps.agents
    this.#isDirectory = deps.isDirectory
  }

  list(): MethodResult<'workspace.list'> {
    return { workspaces: this.#layout.snapshot() }
  }

  async create(
    params: MethodParams<'workspace.create'>,
  ): Promise<MethodResult<'workspace.create'>> {
    const cwd = params.cwd === undefined ? undefined : await this.#folder(params.cwd)
    return { workspace: this.#layout.createWorkspace(params.name, cwd) }
  }

  /** Cambia (o quita, con `null`) la carpeta del espacio. Lo ya abierto sigue en la suya; vale para lo nuevo. */
  async setCwd(
    params: MethodParams<'workspace.setCwd'>,
  ): Promise<MethodResult<'workspace.setCwd'>> {
    const cwd = params.cwd === null ? undefined : await this.#folder(params.cwd)
    this.#layout.setWorkspaceCwd(params.workspaceId, cwd)
    return {}
  }

  #folder(path: string): Promise<string> {
    return this.#isDirectory === undefined
      ? Promise.resolve(path)
      : requireFolder(path, this.#isDirectory)
  }

  rename(params: MethodParams<'workspace.rename'>): MethodResult<'workspace.rename'> {
    this.#layout.renameWorkspace(params.workspaceId, params.name)
    return {}
  }

  close(params: MethodParams<'workspace.close'>): MethodResult<'workspace.close'> {
    this.#killPanes(this.#layout.closeWorkspace(params.workspaceId))
    return {}
  }

  createTab(params: MethodParams<'tab.create'>): MethodResult<'tab.create'> {
    return { tab: this.#layout.createTab(params.workspaceId, params.title) }
  }

  closeTab(params: MethodParams<'tab.close'>): MethodResult<'tab.close'> {
    this.#killPanes(this.#layout.closeTab(params.tabId))
    return {}
  }

  focusTab(params: MethodParams<'tab.focus'>): MethodResult<'tab.focus'> {
    this.#layout.focusTab(params.tabId)
    return {}
  }

  moveTab(params: MethodParams<'tab.move'>): MethodResult<'tab.move'> {
    this.#layout.moveTab(params.tabId, params.index, params.workspaceId)
    return {}
  }

  renameTab(params: MethodParams<'tab.rename'>): MethodResult<'tab.rename'> {
    this.#layout.renameTab(params.tabId, params.title)
    return {}
  }

  split(params: MethodParams<'pane.split'>): MethodResult<'pane.split'> {
    const pane = this.#layout.split(
      params.paneId,
      params.direction,
      params.kind,
      params.ratio,
      params.path,
    )
    return { pane, layout: this.#layout.layoutOfPane(pane.id) }
  }

  openViewer(params: MethodParams<'viewer.open'>): MethodResult<'viewer.open'> {
    return { pane: this.#layout.openViewer(params.paneId, params.path) }
  }

  closePane(params: MethodParams<'pane.close'>): MethodResult<'pane.close'> {
    this.#layout.closePane(params.paneId)
    this.#terminals.closePane(params.paneId)
    this.#agents?.closePane(params.paneId)
    return {}
  }

  focusPane(params: MethodParams<'pane.focus'>): MethodResult<'pane.focus'> {
    this.#layout.focusPane(params.paneId)
    return {}
  }

  resizePane(params: MethodParams<'pane.resize'>): MethodResult<'pane.resize'> {
    if ('paneId' in params) {
      return { layout: this.#layout.resizePane(params.paneId, params.delta) }
    }
    return {
      layout: this.#layout.resizeBoundaryAt(params.tabId, params.path, params.index, params.delta),
    }
  }

  swapPanes(params: MethodParams<'pane.swap'>): MethodResult<'pane.swap'> {
    return { layout: this.#layout.swapPanes(params.paneId, params.otherPaneId) }
  }

  #killPanes(paneIds: readonly PaneId[]): void {
    for (const id of paneIds) {
      this.#terminals.closePane(id)
      this.#agents?.closePane(id)
    }
  }
}
