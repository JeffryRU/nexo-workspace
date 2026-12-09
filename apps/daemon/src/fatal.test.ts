import { EventEmitter } from 'node:events'
import { FakeLogger } from '@nexo/testkit'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installFatalHandlers } from './fatal.ts'

afterEach(() => {
  vi.useRealTimers()
})

function setup(stop: () => Promise<void> = async () => {}) {
  const proc = new EventEmitter()
  const logger = new FakeLogger()
  const exit = vi.fn()
  const stopSpy = vi.fn(stop)
  const uninstall = installFatalHandlers({ proc, logger, stop: stopSpy, exit, timeoutMs: 1000 })
  return { proc, logger, exit, stop: stopSpy, uninstall }
}

describe('installFatalHandlers', () => {
  it('una promesa rechazada sin manejar se registra, apaga en orden y sale con 1', async () => {
    const s = setup()
    s.proc.emit('unhandledRejection', new Error('se perdió una promesa'))
    await vi.waitFor(() => expect(s.exit).toHaveBeenCalledWith(1))
    expect(s.stop).toHaveBeenCalledTimes(1)
    expect(s.logger.entries[0]).toMatchObject({
      level: 'error',
      fields: { error: 'Error: se perdió una promesa' },
    })
  })

  it('una excepción sin capturar hace lo mismo', async () => {
    const s = setup()
    s.proc.emit('uncaughtException', new TypeError('x'))
    await vi.waitFor(() => expect(s.exit).toHaveBeenCalledWith(1))
    expect(s.logger.entries[0]?.message).toContain('excepción sin capturar')
  })

  it('quitar los manejadores deja el proceso como estaba', () => {
    const s = setup()
    s.uninstall()
    expect(s.proc.listenerCount('unhandledRejection')).toBe(0)
    expect(s.proc.listenerCount('uncaughtException')).toBe(0)
  })
})
