import { describe, expect, it } from 'vitest'
import { updateApi } from './update-api.ts'

function fake() {
  const calls: { method: string; params: unknown }[] = []
  const handlers = new Map<string, ((d: unknown) => void)[]>()
  const api = updateApi({
    call: (async (method: string, params: unknown) => {
      calls.push({ method, params })
      return {}
    }) as never,
    on: ((event: string, handler: (d: unknown) => void) => {
      const list = handlers.get(event) ?? []
      list.push(handler)
      handlers.set(event, list)
      return () => list.splice(list.indexOf(handler), 1)
    }) as never,
  })
  return { api, calls, handlers }
}

describe('updateApi', () => {
  it('check y apply son envoltorios de update.*', async () => {
    const { api, calls } = fake()
    await api.check()
    await api.check(true)
    await api.apply()
    expect(calls).toEqual([
      { method: 'update.check', params: {} },
      { method: 'update.check', params: { refresh: true } },
      { method: 'update.apply', params: {} },
    ])
  })

  it('onAvailable y onProgress se suscriben a sus eventos y devuelven la baja', () => {
    const { api, handlers } = fake()
    const got: unknown[] = []
    const offA = api.onAvailable((s) => got.push(s))
    const offP = api.onProgress((p) => got.push(p))
    handlers.get('update.available')?.[0]?.({ available: true })
    handlers.get('update.progress')?.[0]?.({ phase: 'downloading' })
    expect(got).toEqual([{ available: true }, { phase: 'downloading' }])
    offA()
    offP()
    expect(handlers.get('update.available')).toHaveLength(0)
    expect(handlers.get('update.progress')).toHaveLength(0)
  })
})
