import type { PaneId, TabId, WorkspaceId } from '@nexo/contracts'
import { createSignal } from 'solid-js'
import type { Actions } from '../state/actions.ts'
import type { TabState, WorkspaceState } from '../state/model.ts'
import type { Settings } from '../state/settings.ts'
import { type AppStore, activeTabOf, findPaneTab, findWorkspace } from '../state/store.ts'
import type { UiState } from '../state/ui.ts'
import { pickTab, type Zone, zoneOf } from './tabs.ts'

export type WindowView = 'agents' | 'board'

type TabByWorkspace = Readonly<Record<string, TabId>>

/**
 * Qué se ve y dónde en cada estilo de ventana. En la clásica todas las pestañas van a la zona principal; en la de
 * agentes las que solo tienen terminales van al cajón inferior. El resto de la interfaz (pestañas, atajos, avisos)
 * pregunta aquí y no distingue estilos por su cuenta. No toca el protocolo: el daemon sigue viendo pestañas normales.
 */
export function createWindowModel(deps: {
  store: AppStore
  ui: UiState
  actions: Actions
  settings: Settings
}) {
  const { store, ui, actions, settings } = deps
  const [view, setView] = createSignal<WindowView>('agents')
  const [terminalOpen, setTerminalOpen] = createSignal(false)
  const [terminalMaximized, setTerminalMaximized] = createSignal(false)
  /** Zona que tiene el teclado: decide a qué panel van los atajos y quién recupera el foco. */
  const [zone, setZone] = createSignal<Zone>('stage')
  // Última pestaña vista de cada zona: el daemon solo guarda una pestaña activa por espacio y puede ser de la otra.
  const [lastStage, setLastStage] = createSignal<TabByWorkspace>({})
  const [lastTerminal, setLastTerminal] = createSignal<TabByWorkspace>({})

  const agentsWindow = () => settings.windowStyle() === 'agents'
  // Con `store.state` (reactivo), no con la instantánea que usan las órdenes.
  const currentWorkspace = () =>
    findWorkspace(store.state, ui.activeWorkspaceId()) ?? store.state.workspaces[0]

  const tabsIn = (w: WorkspaceState | undefined, z: Zone): TabState[] => {
    if (w === undefined) return []
    if (!agentsWindow()) return z === 'stage' ? w.tabs : []
    return w.tabs.filter((t) => zoneOf(t) === z)
  }
  const tabIn = (w: WorkspaceState | undefined, z: Zone): TabState | undefined => {
    if (w === undefined) return undefined
    if (z === 'terminal')
      return agentsWindow() ? pickTab(w, z, [lastTerminal()[w.id], w.activeTabId]) : undefined
    // Al cerrar la activa, su cierre llega antes que la nueva activa: entre medias no se enseña otra que no toca.
    if (w.activeTabId !== undefined && !w.tabs.some((t) => t.id === w.activeTabId)) return undefined
    return agentsWindow() ? pickTab(w, z, [w.activeTabId, lastStage()[w.id]]) : activeTabOf(w)
  }

  const boardShown = () => agentsWindow() && view() === 'board'
  const terminalShown = () => agentsWindow() && terminalOpen()
  /** En una ventana estrecha la lista de agentes ocupa toda la ventana y tapa lo demás. */
  const listCovers = () => agentsWindow() && ui.narrow() && ui.drawerOpen()
  /** El cajón ocupa toda la zona principal: ampliado o en una ventana estrecha, donde no caben los dos. */
  const terminalCovers = () => terminalShown() && (terminalMaximized() || ui.narrow())
  const stageShown = () => !boardShown() && !listCovers() && !terminalCovers()

  const showTerminalTab = (workspaceId: WorkspaceId, tabId: TabId) => {
    ui.setActiveWorkspaceId(workspaceId)
    setLastTerminal((prev) => ({ ...prev, [workspaceId]: tabId }))
    setTerminalOpen(true)
    setZone('terminal')
    ui.setDrawerOpen(false)
  }

  /** Pone delante la zona principal (sin tablero, lista estrecha ni cajón ampliado). */
  const showStage = () => {
    setView('agents')
    setTerminalMaximized(false)
    if (ui.narrow()) setTerminalOpen(false)
    setZone('stage')
    ui.setDrawerOpen(false)
  }

  const model = {
    agentsWindow,
    view,
    boardShown,
    listCovers,
    stageShown,
    terminalCovers,
    terminalShown,
    terminalMaximized,
    setTerminalMaximized,
    zone: () => (terminalShown() ? zone() : 'stage'),
    setZone,
    tabsIn,
    tabIn,
    /** Pestaña a la que van los atajos: la del cajón si tiene el teclado; si no, la de la zona principal. */
    currentTab(): TabState | undefined {
      // Con el tablero delante ningún atajo debe actuar sobre un panel que no se ve.
      if (model.zone() === 'stage' && !stageShown()) return undefined
      return tabIn(currentWorkspace(), model.zone())
    },
    /** La pestaña que se ve en la zona principal, si se ve alguna. */
    stageTab: (): TabState | undefined =>
      stageShown() ? tabIn(currentWorkspace(), 'stage') : undefined,
    /** ¿Manda el teclado en la zona de esta pestaña? (sin cajón, siempre). */
    ownsKeyboard: (tab: TabState): boolean =>
      !terminalShown() || (zoneOf(tab) ?? 'stage') === zone(),
    /** Pestañas que el usuario tiene delante (para dar por visto lo terminado). */
    visibleTabs(): TabState[] {
      const terminal = terminalShown() && !listCovers()
      const tabs = [model.stageTab(), terminal ? tabIn(currentWorkspace(), 'terminal') : undefined]
      return tabs.filter((t) => t !== undefined)
    },

    showView(next: WindowView): void {
      setView(next)
      setTerminalMaximized(false)
      if (next === 'board') ui.setDrawerOpen(false)
    },

    /** Recuerda la pestaña principal de un espacio; la llama el efecto que sigue a la activa. */
    rememberStage(workspaceId: WorkspaceId, tabId: TabId): void {
      if (lastStage()[workspaceId] !== tabId)
        setLastStage((prev) => ({ ...prev, [workspaceId]: tabId }))
    },

    showStage,
    selectTerminal: showTerminalTab,

    selectStage(workspaceId: WorkspaceId, tabId: TabId): void {
      showStage()
      void actions.selectTab(workspaceId, tabId)
    },

    selectWorkspace(workspaceId: WorkspaceId): void {
      showStage()
      actions.selectWorkspace(workspaceId)
    },

    hideTerminal(): void {
      setTerminalOpen(false)
      setTerminalMaximized(false)
      setZone('stage')
    },

    /** Muestra el cajón con las terminales del espacio; si no tiene ninguna, la crea. */
    async openTerminal(
      workspaceId: WorkspaceId | undefined = actions.currentWorkspaceId(),
    ): Promise<void> {
      const tab = tabIn(findWorkspace(store.state, workspaceId), 'terminal')
      if (workspaceId === undefined || tab === undefined) await model.newTerminal(workspaceId)
      else showTerminalTab(workspaceId, tab.id)
    },

    /** Terminal nueva: en el cajón o, en la ventana clásica, en una pestaña más. */
    async newTerminal(
      workspaceId: WorkspaceId | undefined = actions.currentWorkspaceId(),
    ): Promise<void> {
      if (!agentsWindow()) return void (await actions.newTab(workspaceId))
      const stage = tabIn(findWorkspace(store.state, workspaceId), 'stage')
      const created = await actions.newTab(workspaceId)
      if (created === undefined) return
      showTerminalTab(created.workspaceId, created.tabId)
      // El daemon activa la pestaña creada: se le devuelve la del agente, que es la que debe salir al volver a abrir.
      if (stage !== undefined) await actions.selectTab(created.workspaceId, stage.id)
    },

    toggleTerminal(): void {
      if (terminalShown()) model.hideTerminal()
      else if (agentsWindow()) void model.openTerminal()
    },

    /** Lleva al usuario a un panel, esté en la zona principal o en el cajón. */
    async reveal(paneId: PaneId): Promise<void> {
      const found = findPaneTab(store.snapshot(), paneId)
      if (found === undefined) return
      if (agentsWindow() && zoneOf(found.tab) === 'terminal') {
        showTerminalTab(found.workspace.id, found.tab.id)
        await actions.focusPane(paneId)
        return
      }
      showStage()
      await actions.revealPane(paneId)
    },

    /** Abre un archivo junto al panel que se usa en la zona principal (enlaces que no nacen en un panel). */
    async openFile(path: string): Promise<void> {
      const paneId = tabIn(currentWorkspace(), 'stage')?.focusedPaneId
      if (paneId == null) return
      showStage()
      await actions.openInViewer(paneId, path)
    },

    async newAgent(workspaceId?: WorkspaceId): Promise<void> {
      showStage()
      if (workspaceId !== undefined) ui.setActiveWorkspaceId(workspaceId)
      await actions.newAgentTab(workspaceId)
    },
  }
  return model
}

export type WindowModel = ReturnType<typeof createWindowModel>
