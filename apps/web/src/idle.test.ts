import { afterEach, describe, expect, it, vi } from 'vitest'
import { whenIdle } from './idle.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('whenIdle', () => {
  it('usa requestIdleCallback con el plazo máximo y se puede cancelar', () => {
    const request = vi.fn((_cb: () => void, _o?: { timeout: number }) => 7)
    const cancel = vi.fn()
    vi.stubGlobal('requestIdleCallback', request)
    vi.stubGlobal('cancelIdleCallback', cancel)
    const cb = vi.fn()
    const stop = whenIdle(cb, 1234)
    expect(request).toHaveBeenCalledWith(cb, { timeout: 1234 })
    stop()
    expect(cancel).toHaveBeenCalledWith(7)
  })

  it('sin requestIdleCallback cae a un temporizador y cancelar lo evita', () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestIdleCallback', undefined)
    const cb = vi.fn()
    whenIdle(cb, 2000, 50)
    vi.advanceTimersByTime(49)
    expect(cb).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2)
    expect(cb).toHaveBeenCalledTimes(1)
    const cancelled = vi.fn()
    whenIdle(cancelled, 2000, 50)()
    vi.advanceTimersByTime(500)
    expect(cancelled).not.toHaveBeenCalled()
  })

  it('cancelar sin cancelIdleCallback no lanza', () => {
    vi.stubGlobal('requestIdleCallback', () => 1)
    vi.stubGlobal('cancelIdleCallback', undefined)
    expect(() => whenIdle(() => {})()).not.toThrow()
  })
})
