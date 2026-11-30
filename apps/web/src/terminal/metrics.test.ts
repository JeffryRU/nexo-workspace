import { describe, expect, it, vi } from 'vitest'
import { type DprEnv, type FontsLike, watchDevicePixelRatio, watchFonts } from './metrics.ts'

function fakeMedia() {
  const queries: { query: string; listeners: Set<() => void> }[] = []
  const env: DprEnv = {
    devicePixelRatio: 1,
    matchMedia(query) {
      const entry = { query, listeners: new Set<() => void>() }
      queries.push(entry)
      return {
        addEventListener: (_t, cb) => entry.listeners.add(cb),
        removeEventListener: (_t, cb) => entry.listeners.delete(cb),
      }
    },
  }
  const fire = () => {
    for (const cb of [...(queries.at(-1)?.listeners ?? [])]) cb()
  }
  return { env, queries, fire }
}

describe('watchDevicePixelRatio', () => {
  it('avisa en cada cambio y vuelve a armar la consulta con la escala nueva', () => {
    const { env, queries, fire } = fakeMedia()
    const cb = vi.fn()
    watchDevicePixelRatio(env, cb)
    expect(queries.map((q) => q.query)).toEqual(['(resolution: 1dppx)'])
    env.devicePixelRatio = 1.25
    fire()
    expect(cb).toHaveBeenCalledTimes(1)
    expect(queries.map((q) => q.query)).toEqual(['(resolution: 1dppx)', '(resolution: 1.25dppx)'])
    expect(queries[0]?.listeners.size).toBe(0)
    env.devicePixelRatio = 1.5
    fire()
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('al desarmar no avisa ni deja oyentes', () => {
    const { env, queries, fire } = fakeMedia()
    const cb = vi.fn()
    const stop = watchDevicePixelRatio(env, cb)
    stop()
    expect(queries[0]?.listeners.size).toBe(0)
    fire()
    expect(cb).not.toHaveBeenCalled()
  })

  it('ignora avisos sin cambio de escala y usa `resize` de respaldo', () => {
    const { env, queries, fire } = fakeMedia()
    const resize = new Set<() => void>()
    env.addEventListener = (_t, cb) => resize.add(cb)
    env.removeEventListener = (_t, cb) => resize.delete(cb)
    const cb = vi.fn()
    const stop = watchDevicePixelRatio(env, cb)
    fire() // aviso espurio: la escala sigue igual
    for (const l of resize) l()
    expect(cb).not.toHaveBeenCalled()
    env.devicePixelRatio = 1.5
    for (const l of resize) l() // la consulta no avisó, `resize` sí
    expect(cb).toHaveBeenCalledTimes(1)
    expect(queries.at(-1)?.query).toBe('(resolution: 1.5dppx)')
    for (const l of resize) l()
    expect(cb).toHaveBeenCalledTimes(1)
    stop()
    expect(resize.size).toBe(0)
  })

  it('sin matchMedia no hace nada', () => {
    const cb = vi.fn()
    const stop = watchDevicePixelRatio({ devicePixelRatio: 1 } as unknown as DprEnv, cb)
    expect(() => stop()).not.toThrow()
    expect(cb).not.toHaveBeenCalled()
  })
})

describe('watchFonts', () => {
  const make = (ready: Promise<unknown>) => {
    const listeners = new Set<() => void>()
    const fonts: FontsLike = {
      ready,
      addEventListener: (_t, cb) => listeners.add(cb),
      removeEventListener: (_t, cb) => listeners.delete(cb),
    }
    return { fonts, listeners }
  }
  const flush = async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve()
  }

  it('avisa cuando las fuentes están listas y en cada carga posterior', async () => {
    const { fonts, listeners } = make(Promise.resolve())
    const cb = vi.fn()
    watchFonts(fonts, cb)
    await flush()
    expect(cb).toHaveBeenCalledTimes(1)
    for (const l of listeners) l()
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('al desarmar no avisa, aunque `ready` se resuelva después', async () => {
    let resolve: () => void = () => {}
    const { fonts, listeners } = make(new Promise<void>((r) => (resolve = r)))
    const cb = vi.fn()
    const stop = watchFonts(fonts, cb)
    stop()
    resolve()
    await flush()
    expect(listeners.size).toBe(0)
    expect(cb).not.toHaveBeenCalled()
  })

  it('una promesa rechazada ni avisa ni rompe; sin fuentes no hace nada', async () => {
    const cb = vi.fn()
    watchFonts(make(Promise.reject(new Error('x'))).fonts, cb)
    await flush()
    expect(cb).not.toHaveBeenCalled()
    expect(() => watchFonts(undefined, cb)()).not.toThrow()
  })
})
