import { settingsApi } from '@nexo/client'
import type { SettingsView } from '@nexo/contracts'
import { useQuery, useQueryClient } from '@tanstack/solid-query'
import { createEffect, onCleanup } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es } from '../i18n/es.ts'

/** Clave compartida de los ajustes en caliente: la leen el diálogo y el redactor de los agentes. */
export const SETTINGS_KEY = ['settings'] as const

export function useSettings() {
  const app = useModel()
  return useQuery(() => ({
    queryKey: SETTINGS_KEY,
    queryFn: async (): Promise<SettingsView> => {
      const client = app.agentClient()
      if (client === undefined) throw new Error(es.status.offline)
      return settingsApi(client).get()
    },
    enabled: app.status() === 'open',
    // El evento `settings.changed` la mantiene al día; solo se relee al reconectar.
    staleTime: Number.POSITIVE_INFINITY,
  }))
}

/** Aplica `settings.changed` (de esta ventana o de otra, o de la CLI) sin volver a preguntar al daemon. */
export function useSettingsEvents(): void {
  const app = useModel()
  const queryClient = useQueryClient()
  createEffect(() => {
    const client = app.status() === 'open' ? app.agentClient() : undefined
    if (client === undefined) return
    // Al (re)conectar puede haberse perdido un cambio: se relee una vez.
    void queryClient.invalidateQueries({ queryKey: SETTINGS_KEY })
    const off = client.on('settings.changed', (view) => {
      queryClient.setQueryData(SETTINGS_KEY, view)
    })
    onCleanup(off)
  })
}
