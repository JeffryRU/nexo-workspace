import type { SettingsView } from '@nexo/contracts'
import { type AgentHarnessOptions, mountAgent, settle } from '../agent/test-helpers.ts'

export const view = (over: Partial<SettingsView> = {}): SettingsView => ({
  defaultCwd: '/home/ana',
  defaultCwdSource: 'system',
  systemDefaultCwd: '/home/ana',
  platform: 'linux',
  credentials: { claudeOAuthToken: false, anthropicApiKey: false },
  ...over,
})

export type SettingsHarnessOptions = AgentHarnessOptions & {
  settings?: Partial<SettingsView>
  /** Carpetas que el daemon falso da por existentes. */
  dirs?: string[]
}

/** Aplicación con un panel de agente sin sesión y un daemon falso que sirve `settings.*`. */
export async function mountSettings(options: SettingsHarnessOptions = {}) {
  const state = { view: view(options.settings) }
  const dirs = new Set(options.dirs ?? ['/home/ana', '/home/ana/proyecto'])
  const h = await mountAgent({
    withSession: false,
    ...options,
    setup: (client) => {
      client.handlers.set('settings.get', () => structuredClone(state.view))
      client.handlers.set('settings.configure', (p) => {
        const { defaultCwd } = p as { defaultCwd?: string | null }
        if (defaultCwd === null) {
          state.view = {
            ...state.view,
            defaultCwd: state.view.systemDefaultCwd,
            defaultCwdSource: 'system',
          }
        } else if (defaultCwd !== undefined) {
          if (!dirs.has(defaultCwd)) {
            throw Object.assign(new Error('la carpeta no existe o no es un directorio'), {
              code: 'INVALID_PARAMS',
            })
          }
          state.view = { ...state.view, defaultCwd, defaultCwdSource: 'user' }
        }
        return structuredClone(state.view)
      })
      options.setup?.(client)
    },
  })
  return { ...h, settingsState: state }
}

export type SettingsHarness = Awaited<ReturnType<typeof mountSettings>>

export async function openSettings(h: SettingsHarness): Promise<void> {
  const button = h.container.querySelector<HTMLButtonElement>('.settings-toggle')
  if (button === null) throw new Error('falta el botón de ajustes')
  button.click()
  await settle(8)
}

export const dialogOf = (h: SettingsHarness): HTMLElement | null =>
  h.container.querySelector<HTMLElement>('.settings-dialog')
