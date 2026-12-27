import { createStore } from 'solid-js/store'

export type SettingsStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const SETTINGS_KEY = 'nexo.settings'

/** `agents`: la ventana centrada en los agentes. `classic`: la anterior (espacios con pestañas), hasta retirarla. */
export const WINDOW_STYLES = ['agents', 'classic'] as const
export type WindowStyle = (typeof WINDOW_STYLES)[number]

/** Tope de una imagen de proveedor ya reducida (64 px): lo que no quepa no es una imagen que guardara Nexo. */
export const MAX_ICON_CHARS = 64 * 1024
const MAX_ICONS = 32
const ICON_DATA = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/
const PROVIDER_ID = /^[a-z][a-z0-9-]{0,31}$/

/** Lo que se guarda (versionado por campos: lo desconocido o de otro tipo se ignora). */
export type StoredSettings = {
  notifications: boolean
  companionHidden: boolean
  sidebarCollapsed: boolean
  windowStyle: WindowStyle
  detailsOpen: boolean
  /** Imagen que el usuario eligió para cada proveedor (`data:image/png`), por id. */
  providerIcons: Record<string, string>
}

export const DEFAULT_SETTINGS: StoredSettings = {
  notifications: false,
  companionHidden: false,
  sidebarCollapsed: false,
  windowStyle: 'agents',
  detailsOpen: true,
  providerIcons: {},
}

export const isProviderIcon = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= MAX_ICON_CHARS && ICON_DATA.test(value)

function readIcons(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const valid = Object.entries(value).filter(([id, v]) => PROVIDER_ID.test(id) && isProviderIcon(v))
  return Object.fromEntries(valid.slice(0, MAX_ICONS))
}

/** Lee los ajustes guardados; cualquier basura (JSON roto, tipos distintos) cae a los valores por omisión. */
export function readSettings(
  storage: SettingsStorage | undefined,
  defaults: StoredSettings = DEFAULT_SETTINGS,
): StoredSettings {
  const fallback = { ...defaults, providerIcons: { ...defaults.providerIcons } }
  if (storage === undefined) return fallback
  try {
    const raw = storage.getItem(SETTINGS_KEY)
    if (raw === null) return fallback
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return fallback
    const saved = parsed as Partial<Record<keyof StoredSettings, unknown>>
    const flag = (
      key: 'notifications' | 'companionHidden' | 'sidebarCollapsed' | 'detailsOpen',
    ): boolean => {
      const value = saved[key]
      return typeof value === 'boolean' ? value : defaults[key]
    }
    return {
      notifications: flag('notifications'),
      companionHidden: flag('companionHidden'),
      sidebarCollapsed: flag('sidebarCollapsed'),
      detailsOpen: flag('detailsOpen'),
      windowStyle: WINDOW_STYLES.find((s) => s === saved.windowStyle) ?? defaults.windowStyle,
      providerIcons: readIcons(saved.providerIcons),
    }
  } catch {
    return fallback
  }
}

/**
 * Ajustes de la interfaz que sobreviven a recargar: se guardan en el almacenamiento local del navegador o del
 * WebView (no hay todavía ajustes del lado del daemon). Si el almacenamiento falla, solo se pierde la memoria.
 */
export function createSettings(storage?: SettingsStorage, defaults: Partial<StoredSettings> = {}) {
  const [state, setState] = createStore<StoredSettings>(
    readSettings(storage, { ...DEFAULT_SETTINGS, ...defaults }),
  )
  const save = (): void => {
    try {
      storage?.setItem(SETTINGS_KEY, JSON.stringify(state))
    } catch {
      // cuota o acceso bloqueado
    }
  }
  const setter =
    <K extends keyof StoredSettings>(key: K) =>
    (value: StoredSettings[K]): void => {
      setState({ [key]: value } as Pick<StoredSettings, K>)
      save()
    }
  return {
    notifications: () => state.notifications,
    setNotifications: setter('notifications'),
    /** La mascota se oculta (F5.3): es una preferencia de esta ventana, como las notificaciones. */
    companionHidden: () => state.companionHidden,
    setCompanionHidden: setter('companionHidden'),
    /** La barra lateral colapsada (F5.4): preferencia de esta ventana para anchos amplios; en estrecho es un cajón. */
    sidebarCollapsed: () => state.sidebarCollapsed,
    setSidebarCollapsed: setter('sidebarCollapsed'),
    windowStyle: () => state.windowStyle,
    setWindowStyle: setter('windowStyle'),
    /** Panel de detalles del agente a la derecha (solo en la ventana de agentes y si cabe). */
    detailsOpen: () => state.detailsOpen,
    setDetailsOpen: setter('detailsOpen'),
    providerIcon(provider: string): string | undefined {
      // Primero se lee: `hasOwn` no avisa a Solid y una imagen recién elegida no se vería hasta recargar.
      const icon = state.providerIcons[provider]
      return Object.hasOwn(state.providerIcons, provider) ? icon : undefined
    },
    /** Guarda la imagen de un proveedor (`undefined` la quita). Devuelve si era válida. */
    setProviderIcon(provider: string, icon: string | undefined): boolean {
      if (!PROVIDER_ID.test(provider)) return false
      if (icon !== undefined && !isProviderIcon(icon)) return false
      // `undefined` borra la clave en un store de Solid.
      setState('providerIcons', { [provider]: icon } as Record<string, string>)
      save()
      return true
    },
  }
}

export type Settings = ReturnType<typeof createSettings>

/** `localStorage` si se puede usar (puede lanzar con las cookies bloqueadas o en ventanas privadas). */
export function browserStorage(win: {
  localStorage?: SettingsStorage
}): SettingsStorage | undefined {
  try {
    return win.localStorage
  } catch {
    return undefined
  }
}
