import { EventEmitter } from 'node:events'
import type { LoggerPort } from '@nexo/core'
import { FakeLogger } from '@nexo/testkit'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installFatalHandlers } from './fatal.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('installFatalHandlers (adversarial)', () => {
  it('una ráfaga de fallos dispara un solo apagado y una sola salida', async () => {
    const proc = new EventEmitter()
    const logger = new FakeLogger()
    const exit = vi.fn()
    let release!: () => void
    const stop = vi.fn(() => new Promise<void>((r) => (release = r)))
    installFatalHandlers({ proc, logger, stop, exit, timeoutMs: 10_000 })
    for (let i = 0; i < 100; i++) {
      proc.emit(i % 2 === 0 ? 'unhandledRejection' : 'uncaughtException', new Error(`f${i}`))
    }
    release()
    await vi.waitFor(() => expect(exit).toHaveBeenCalledTimes(1))
    expect(stop).toHaveBeenCalledTimes(1)
    expect(logger.entries).toHaveLength(100)
  })

  it('un stop que lanza o rechaza sale igual con 1 y lo registra', async () => {
    for (const stop of [
      () => {
        throw new Error('stop síncrono roto')
      },
      () => Promise.reject(new Error('stop asíncrono roto')),
    ]) {
      const proc = new EventEmitter()
      const logger = new FakeLogger()
      const exit = vi.fn()
      installFatalHandlers({ proc, logger, stop, exit, timeoutMs: 10_000 })
      proc.emit('unhandledRejection', 'motivo')
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
      expect(logger.entries.map((e) => e.message)).toContain(
        'el apagado tras un fallo fatal también falló',
      )
    }
  })

  it('un stop que nunca termina sale al vencer el plazo', async () => {
    vi.useFakeTimers()
    const proc = new EventEmitter()
    const exit = vi.fn()
    installFatalHandlers({
      proc,
      logger: new FakeLogger(),
      stop: () => new Promise<void>(() => {}),
      exit,
      timeoutMs: 1000,
    })
    proc.emit('uncaughtException', new Error('x'))
    vi.advanceTimersByTime(999)
    expect(exit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(exit).toHaveBeenCalledTimes(1)
  })

  it('un logger que lanza no impide apagar; valores raros no rompen nada', async () => {
    const broken: LoggerPort = {
      debug() {},
      info() {},
      warn() {},
      error() {
        throw new Error('disco lleno')
      },
    }
    const proc = new EventEmitter()
    const exit = vi.fn()
    installFatalHandlers({ proc, logger: broken, stop: async () => {}, exit, timeoutMs: 1000 })
    proc.emit('unhandledRejection', Object.create(null))
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
  })
})
