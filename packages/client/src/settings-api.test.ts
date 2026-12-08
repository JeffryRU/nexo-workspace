import { describe, expect, it } from 'vitest'
import { settingsApi } from './settings-api.ts'

function fake() {
  const calls: { method: string; params: unknown }[] = []
  const handlers: ((d: unknown) => void)[] = []
  const api = settingsApi({
    call: (async (method: string, params: unknown) => {
      calls.push({ method, params })
      return {}
    }) as never,
    on: ((event: string, handler: (d: unknown) => void) => {
      expect(event).toBe('settings.changed')
      handlers.push(handler)
      return () => handlers.splice(handlers.indexOf(handler), 1)
    }) as never,
  })
  return { api, calls, handlers }
}

describe('settingsApi', () => {
  it('cada método llama a su settings.*', async () => {
    const { api, calls } = fake()
    await api.get()
    await api.configure({ defaultCwd: '/home/ana' })
    await api.configure({ credentials: { claudeOAuthToken: null } })
    expect(calls).toEqual([
      { method: 'settings.get', params: {} },
      { method: 'settings.configure', params: { defaultCwd: '/home/ana' } },
      { method: 'settings.configure', params: { credentials: { claudeOAuthToken: null } } },
    ])
  })

  it('onChanged se suscribe a settings.changed y devuelve la baja', () => {
    const { api, handlers } = fake()
    const seen: unknown[] = []
    const off = api.onChanged((v) => seen.push(v))
    handlers[0]?.({ defaultCwd: '/x' })
    expect(seen).toEqual([{ defaultCwd: '/x' }])
    off()
    expect(handlers).toHaveLength(0)
  })
})
