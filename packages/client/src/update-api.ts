import type { MethodResult, UpdateProgress, UpdateStatus } from '@nexo/contracts'
import type { CallOptions, NexoClient } from './client.ts'

type Caller = Pick<NexoClient, 'call' | 'on'>

/**
 * Métodos `update.*` con nombre y tipos. `check` lee el estado de las actualizaciones (con `refresh`, consulta
 * GitHub ahora); `apply` descarga y deja lista la versión nueva; `onAvailable` y `onProgress` avisan de los eventos
 * `update.available` y `update.progress`.
 */
export function updateApi(client: Caller) {
  return {
    check: (refresh = false, o?: CallOptions<MethodResult<'update.check'>>) =>
      client.call('update.check', refresh ? { refresh: true } : {}, o),
    apply: (o?: CallOptions<MethodResult<'update.apply'>>) => client.call('update.apply', {}, o),
    onAvailable: (handler: (status: UpdateStatus) => void): (() => void) =>
      client.on('update.available', handler),
    onProgress: (handler: (progress: UpdateProgress) => void): (() => void) =>
      client.on('update.progress', handler),
  }
}

export type UpdateApi = ReturnType<typeof updateApi>
