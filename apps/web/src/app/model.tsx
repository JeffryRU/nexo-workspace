import { PaneId, TerminalId } from '@nexo/contracts'
import { createContext, useContext } from 'solid-js'
import { AgentPaneModel } from '../agent/pane-model.ts'
import { AgentRegistry } from '../agent/registry.ts'
import { type AttentionModel, createAttentionModel } from '../attention/model.ts'
import { createNotifications, type Notifications } from '../attention/notifications.ts'
import { type Notifier, nullNotifier } from '../attention/notifier.ts'
import type { DaemonSession } from '../daemon/session.ts'
import { createSettings, type Settings, type SettingsStorage } from '../state/settings.ts'
import { PaneSession, SessionRegistry } from '../terminal/pane-session.ts'
import type { XtermFactory } from '../terminal/xterm-adapter.ts'
import { readyXtermLoader, type XtermLoader } from '../terminal/xterm-loader.ts'
import { createViewerHistory, type ViewerHistory } from '../viewer/history.ts'

export type AppModel = DaemonSession & {
  sessions: SessionRegistry
  /** Carga diferida de xterm: `TerminalView` espera a `ready()` antes de crear la primera terminal. */
  xtermLoader: XtermLoader
  agents: AgentRegistry
  attention: AttentionModel
  settings: Settings
  notifications: Notifications
  frame: (cb: () => void) => void
  /** Pila «Atrás» de cada visor. */
  viewerHistory: ViewerHistory
}

const defaultFrame = (cb: () => void) => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => cb())
  else setTimeout(cb, 16)
}

const defaultObserve = (el: HTMLElement, cb: () => void): (() => void) => {
  if (typeof ResizeObserver === 'undefined') return () => {}
  const observer = new ResizeObserver(() => cb())
  observer.observe(el)
  return () => observer.disconnect()
}

/** Una terminal recién mostrada carga WebGL si sigue a la vista tras esta espera (ver `PaneSessionDeps`). */
const WEBGL_DELAY_MS = 150

/** Añade al estado de la sesión el registro de terminales de xterm (una por panel). */
export function createAppModel(
  session: DaemonSession,
  xterm: XtermFactory | XtermLoader,
  frame: (cb: () => void) => void = defaultFrame,
  options: {
    webglDelayMs?: number
    /** Notificaciones del sistema (por omisión, ninguna). */
    notifier?: Notifier
    /** Dónde se guardan los ajustes (por omisión, solo en memoria). */
    storage?: SettingsStorage | undefined
  } = {},
): AppModel {
  const xtermLoader = typeof xterm === 'function' ? readyXtermLoader(xterm) : xterm
  const io = {
    spawn: (paneId: string, cols: number, rows: number) =>
      void session.actions.spawn(PaneId.parse(paneId), cols, rows),
    write: (terminalId: string, data: string) =>
      void session.actions.write(TerminalId.parse(terminalId), data),
    resize: (terminalId: string, cols: number, rows: number) =>
      void session.actions.resizeTerminal(TerminalId.parse(terminalId), cols, rows),
  }
  const sessions = new SessionRegistry(
    (paneId) =>
      new PaneSession({
        paneId,
        xterm: xtermLoader.factory(),
        hub: session.hub,
        io,
        frame,
        observe: defaultObserve,
        webglDelayMs: options.webglDelayMs ?? WEBGL_DELAY_MS,
      }),
  )
  const agents = new AgentRegistry(
    (paneId) =>
      new AgentPaneModel({
        paneId,
        getClient: () => session.agentClient(),
        frame,
      }),
  )
  const attention = createAttentionModel({ store: session.store, agents })
  const settings = createSettings(options.storage)
  const notifications = createNotifications({
    notifier: options.notifier ?? nullNotifier,
    settings,
    showError: (message) => session.ui.showError(message),
  })
  return {
    ...session,
    sessions,
    xtermLoader,
    agents,
    attention,
    settings,
    notifications,
    frame,
    viewerHistory: createViewerHistory(),
  }
}

const Context = createContext<AppModel>()

export const ModelProvider = Context.Provider

export function useModel(): AppModel {
  const model = useContext(Context)
  if (model === undefined) throw new Error('falta el proveedor del modelo')
  return model
}
