import type { UpdateStatus } from '@nexo/contracts'
import { settle } from '../agent/test-helpers.ts'
import { mountHistory } from '../history/test-helpers.ts'

export const status = (over: Partial<UpdateStatus> = {}): UpdateStatus => ({
  enabled: true,
  current: '1.0.0',
  latest: '1.2.0',
  available: true,
  install: 'appimage',
  apply: 'replace',
  phase: 'idle',
  releaseUrl: 'https://github.com/JeffryRU/nexo-workspace/releases/tag/v1.2.0',
  publishedAt: '2026-12-01T12:00:00Z',
  notes: '## Novedades\n- Se actualiza sola',
  ...over,
})

type Win = { __TAURI__?: unknown }

/** Simula la app de escritorio: un `invoke` que registra los comandos. */
export function fakeTauri(result: () => Promise<unknown> = async () => undefined) {
  const invoked: string[] = []
  ;(window as Win).__TAURI__ = {
    core: {
      invoke: (command: string) => {
        invoked.push(command)
        return result()
      },
    },
  }
  return invoked
}

export function clearTauri(): void {
  delete (window as Win).__TAURI__
}

/** Aplicación con un daemon falso que sirve `update.check` y `update.apply`. */
export async function mountUpdate(
  initial: UpdateStatus | (() => UpdateStatus),
  apply: () => unknown = () => ({ ready: 'relaunch', version: '1.2.0' }),
) {
  const h = await mountHistory({
    setup: (client) => {
      client.handlers.set('update.check', () =>
        typeof initial === 'function' ? initial() : initial,
      )
      client.handlers.set('update.apply', () => apply())
    },
  })
  await settle(10)
  return h
}

export const toggle = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.update-toggle')
export const dialog = (root: HTMLElement) => root.querySelector<HTMLElement>('.update-dialog')
export const button = (root: HTMLElement, text: string) =>
  [...root.querySelectorAll<HTMLElement>('.update-dialog button, .update-dialog a')].find(
    (b) => b.textContent?.trim() === text,
  )
