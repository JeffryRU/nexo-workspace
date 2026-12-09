import type { MethodParams, MethodResult, SettingsView } from '@nexo/contracts'
import type { CallOptions, NexoClient } from './client.ts'

type Caller = Pick<NexoClient, 'call' | 'on'>

/**
 * Métodos `settings.*` (ajustes en caliente) con nombre y tipos. `onChanged` avisa del evento `settings.changed`
 * (la vista entera, sin secretos). Las credenciales se mandan con `configure` y nunca vuelven: la vista solo dice
 * si hay una en memoria.
 */
export function settingsApi(client: Caller) {
  return {
    get: (o?: CallOptions<MethodResult<'settings.get'>>) => client.call('settings.get', {}, o),
    configure: (
      p: MethodParams<'settings.configure'>,
      o?: CallOptions<MethodResult<'settings.configure'>>,
    ) => client.call('settings.configure', p, o),
    onChanged: (handler: (view: SettingsView) => void): (() => void) =>
      client.on('settings.changed', handler),
  }
}

export type SettingsApi = ReturnType<typeof settingsApi>
