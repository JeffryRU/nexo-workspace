import type { PaneId } from '@nexo/contracts'
import type { AppModel } from '../app/model.tsx'
import { type Direction, neighborPane } from '../layout/tree.ts'
import { findWorkspace } from '../state/store.ts'
import { GOTO_ACTIONS, matchShortcut, type ShortcutAction } from './keymap.ts'

const DIRECTIONS: Partial<Record<ShortcutAction, Direction>> = {
  'pane.focus-left': 'left',
  'pane.focus-right': 'right',
  'pane.focus-up': 'up',
  'pane.focus-down': 'down',
}

/** Ejecuta la acción de un atajo sobre el estado actual. */
export function runShortcut(action: ShortcutAction, model: AppModel): void {
  const { store, ui, actions, window: view } = model
  const state = store.snapshot()
  const workspace = findWorkspace(state, actions.currentWorkspaceId())
  const tab = view.currentTab()
  // Los atajos de pestaña recorren las de la zona que tiene el teclado (los agentes o las terminales del cajón).
  const tabs = view.tabsIn(workspace, view.zone())
  const focused = tab?.focusedPaneId ?? undefined

  const goToTab = (index: number) => {
    const target = tabs[index]
    if (workspace === undefined || target === undefined) return
    if (view.zone() === 'terminal') view.selectTerminal(workspace.id, target.id)
    else view.selectStage(workspace.id, target.id)
  }
  const cycle = (step: number) => {
    if (workspace === undefined || tab === undefined) return
    const i = tabs.findIndex((t) => t.id === tab.id)
    const n = tabs.length
    goToTab((i + step + n) % n)
  }

  const direction = DIRECTIONS[action]
  if (direction !== undefined) {
    if (tab === undefined || focused === undefined) return
    const next = neighborPane(tab.layout, focused, direction)
    if (next !== undefined) void actions.focusPane(next)
    return
  }
  const gotoIndex = GOTO_ACTIONS.indexOf(action)
  if (gotoIndex >= 0) {
    goToTab(gotoIndex)
    return
  }

  switch (action) {
    case 'tab.new':
      void view.newTerminal(workspace?.id)
      return
    case 'pane.close':
      if (focused !== undefined) void actions.closePane(focused as PaneId)
      return
    case 'pane.split-right':
      if (focused !== undefined) void actions.splitPane(focused as PaneId, 'row')
      return
    case 'pane.split-down':
      if (focused !== undefined) void actions.splitPane(focused as PaneId, 'column')
      return
    case 'agent.new-tab':
      void view.newAgent(workspace?.id)
      return
    case 'agent.split-right':
      if (focused !== undefined) void actions.splitAgent(focused as PaneId, 'row')
      return
    case 'tab.next':
      cycle(1)
      return
    case 'tab.prev':
      cycle(-1)
      return
    case 'attention.next': {
      const target = model.attention.next(focused)
      if (target !== undefined) void view.reveal(target.paneId as PaneId)
      return
    }
    case 'terminal.search':
      ui.setSearchOpen(!ui.searchOpen())
      return
    case 'goto.open':
      ui.setGoToOpen(!ui.goToOpen())
      return
    case 'board.toggle':
      if (view.agentsWindow()) view.showView(view.boardShown() ? 'agents' : 'board')
      return
    case 'terminal.toggle':
      view.toggleTerminal()
      return
    case 'help.toggle':
      ui.setHelpOpen(!ui.helpOpen())
      return
    default:
      return
  }
}

/** Escucha el teclado (en captura) y consume solo lo que el mapa de atajos reconoce. */
export function installShortcuts(
  model: AppModel,
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
  const onKeyDown = (event: Event) => {
    const e = event as KeyboardEvent
    const el = e.target instanceof Element ? e.target : null
    const inTerminal = el?.closest('.xterm') != null
    const inEditable =
      !inTerminal &&
      el !== null &&
      (el.matches('input, textarea, select') || (el as HTMLElement).isContentEditable)
    const action = matchShortcut(e, model.ui.keymap, { inTerminal, inEditable })
    if (action === undefined) return
    // Dentro de un visor con archivos anteriores, Alt+← es «Atrás» (como en un navegador): lo atiende el visor.
    if (action === 'pane.focus-left' && el?.closest('.viewer[data-can-go-back="true"]') != null)
      return
    e.preventDefault()
    e.stopPropagation()
    runShortcut(action, model)
  }
  target.addEventListener('keydown', onKeyDown, true)
  return () => target.removeEventListener('keydown', onKeyDown, true)
}
