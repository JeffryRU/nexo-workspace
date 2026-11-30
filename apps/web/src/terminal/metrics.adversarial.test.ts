import { describe, expect, it, vi } from 'vitest'
import { type DprEnv, watchDevicePixelRatio, watchFonts } from './metrics.ts'

describe('metrics (adversarial)', () => {
  it('una ráfaga de cambios de escala no acumula oyentes', () => {
    const live = new Set<() => void>()
    const env: DprEnv = {
      devicePixelRatio: 1,
      matchMedia: () => ({
        addEventListener: (_t, cb) => live.add(cb),
        removeEventListener: (_t, cb) => live.delete(cb),
      }),
    }
    const cb = vi.fn()
    const stop = watchDevicePixelRatio(env, cb)
    for (let i = 0; i < 1000; i++) {
      env.devicePixelRatio = 1.25 + (i % 7) / 4
      for (const l of [...live]) l()
      expect(live.size).toBe(1)
    }
    expect(cb).toHaveBeenCalledTimes(1000)
    stop()
    expect(live.size).toBe(0)
  })

  it('si el aviso lanza, la consulta ya quedó armada para el cambio siguiente', () => {
    const live = new Set<() => void>()
    const env: DprEnv = {
      devicePixelRatio: 1,
      matchMedia: () => ({
        addEventListener: (_t, cb) => live.add(cb),
        removeEventListener: (_t, cb) => live.delete(cb),
      }),
    }
    const cb = vi.fn(() => {
      throw new Error('falla')
    })
    watchDevicePixelRatio(env, cb)
    env.devicePixelRatio = 2
    expect(() => {
      for (const l of [...live]) l()
    }).toThrow('falla')
    expect(live.size).toBe(1)
  })

  it('desarmar dos veces o desde dentro del aviso no rompe', () => {
    const live = new Set<() => void>()
    const env: DprEnv = {
      devicePixelRatio: 2,
      matchMedia: () => ({
        addEventListener: (_t, cb) => live.add(cb),
        removeEventListener: (_t, cb) => live.delete(cb),
      }),
    }
    let stop: () => void = () => {}
    stop = watchDevicePixelRatio(env, () => stop())
    env.devicePixelRatio = 3
    for (const l of [...live]) l()
    stop()
    expect(live.size).toBe(0)
    const stopFonts = watchFonts(
      { ready: new Promise(() => {}), addEventListener() {}, removeEventListener() {} },
      () => {},
    )
    stopFonts()
    expect(() => stopFonts()).not.toThrow()
  })
})
