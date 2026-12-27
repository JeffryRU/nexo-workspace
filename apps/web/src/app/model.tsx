import { PaneId, TerminalId } from '@nexo/contracts'
import { createContext, useContext } from 'solid-js'
import { AgentPaneModel } from '../agent/pane-model.ts'
import { AgentRegistry } from '../agent/registry.ts'
import { type AttentionModel, createAttentionModel } from '../attention/model.ts'
import { createNotifications, type Notifications } from '../attention/notifications.ts'
import { type Notifier, nullNotifier } from '../attention/notifier.ts'
import type { DaemonSession } from '../daemon/session.ts'
import { createRosterModel, type RosterModel } from '../roster/model.ts'
import { browserRasterize, type Rasterize } from '../settings/rasterize.ts'
import {
  createSettings,
  type Settings,
  type SettingsStorage,
  type StoredSettings,
} from '../state/settings.ts'
import { PaneSession, SessionRegistry } from '../terminal/pane-session.ts'
import type { XtermFactory } from '../terminal/xterm-adapter.ts'
import { readyXtermLoader, type XtermLoader } from '../terminal/xterm-loader.ts'
import { createViewerHistory, type ViewerHistory } from '../viewer/history.ts'
import { createWindowModel, type WindowModel } from '../window/model.ts'

export type AppModel = DaemonSession & {
  sessions: SessionRegistry
  /** Carga diferida de xterm: `TerminalView` espera a `ready()` antes de crear la primera terminal. */
  xtermLoader: XtermLoader
  agents: AgentRegistry
  attention: AttentionModel
  settings: Settings
  /** Qué se ve y dónde según el estilo de ventana elegido. */
  window: WindowModel
  /** Los agentes de todos los espacios, por urgencia. */
  roster: RosterModel
  notifications: Notifications
  /** Reduce las imágenes que el usuario elige para los proveedores. */
  rasterize: Rasterize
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
    /** Valores de los ajustes que aún no se guardaron (por omisión, los de fábrica). */
    settingsDefaults?: Partial<StoredSettings>
    /** Lectura de imágenes (por omisión, la del navegador). */
    rasterize?: Rasterize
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
  const settings = createSettings(options.storage, options.settingsDefaults)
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
    window: createWindowModel({ ...session, settings }),
    roster: createRosterModel({ store: session.store, agents, attention }),
    notifications,
    rasterize: options.rasterize ?? browserRasterize,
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
