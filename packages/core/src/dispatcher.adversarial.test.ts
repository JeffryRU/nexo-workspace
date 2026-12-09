import { createHarness, FakeLogger } from '@nexo/testkit'
import { describe, expect, it } from 'vitest'
import { createDispatcher, describeUnexpected } from './dispatcher.ts'
import type { LoggerPort } from './ports/misc.ts'

function dispatcherThrowing(value: unknown, logger?: LoggerPort) {
  const h = createHarness()
  return createDispatcher({
    workspaces: h.workspaces,
    terminals: h.terminals,
    snapshot: h.snapshot,
    subscribe: () => {
      throw value
    },
    shutdown: () => {},
    ...(logger === undefined ? {} : { logger }),
  })
}

describe('createDispatcher (adversarial): errores inesperados', () => {
  it('valores lanzados raros se registran acotados y nunca rompen la respuesta', async () => {
    const hostile: unknown[] = [
      undefined,
      null,
      42,
      'x'.repeat(100_000),
      Object.create(null),
      {
        toString() {
          throw new Error('toString hostil')
        },
      },
      Object.defineProperty(new Error('m'), 'name', {
        get() {
          throw new Error('name hostil')
        },
      }),
    ]
    for (const value of hostile) {
      const logger = new FakeLogger()
      const out = await dispatcherThrowing(
        value,
        logger,
      )({ method: 'events.subscribe', params: {} })
      expect(out).toEqual({ ok: false, error: { code: 'INTERNAL', message: 'error interno' } })
      expect(logger.entries).toHaveLength(1)
      const fields = logger.entries[0]?.fields as { error: string; stack?: string }
      expect(fields.error.length).toBeLessThanOrEqual(4000)
      expect((fields.stack ?? '').length).toBeLessThanOrEqual(4000)
    }
  })

  it('un logger que lanza no cambia la respuesta', async () => {
    const broken: LoggerPort = {
      debug() {},
      info() {},
      warn() {},
      error() {
        throw new Error('disco lleno')
      },
    }
    const out = await dispatcherThrowing(
      new Error('x'),
      broken,
    )({
      method: 'events.subscribe',
      params: {},
    })
    expect(out).toMatchObject({ ok: false, error: { code: 'INTERNAL' } })
  })

  it('describeUnexpected nunca lanza', () => {
    expect(describeUnexpected(Symbol('s')).error).toBe('Symbol(s)')
    expect(describeUnexpected(new RangeError('r'))).toMatchObject({ error: 'RangeError: r' })
  })
})
