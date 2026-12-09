import type { BusEvent } from '@nexo/core'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { EventFrame } from './event-frame.ts'

const reference = (event: BusEvent, seq: number) =>
  JSON.stringify({ v: 1, event: event.event, seq, data: event.data })

const frameOf = (event: string, data: unknown) => new EventFrame({ event, data } as BusEvent)

describe('EventFrame', () => {
  it('produce el mismo texto que serializar el mensaje entero', () => {
    const event = {
      event: 'terminal.output',
      data: { terminalId: 't1', offset: 3, data: 'ñ\x1b[0m"\\' },
    }
    const frame = new EventFrame(event as BusEvent)
    for (const seq of [0, 1, 42, 2 ** 40]) {
      expect(frame.encode(seq)).toBe(reference(event as BusEvent, seq))
    }
  })

  it('serializa data una sola vez aunque se envíe a muchas conexiones', () => {
    let calls = 0
    const data = {
      toJSON() {
        calls++
        return { n: calls }
      },
    }
    const frame = frameOf('terminal.output', data)
    expect(frame.encode(1)).toBe('{"v":1,"event":"terminal.output","seq":1,"data":{"n":1}}')
    expect(frame.encode(2)).toBe('{"v":1,"event":"terminal.output","seq":2,"data":{"n":1}}')
    expect(calls).toBe(1)
  })

  it('propiedad: coincide con JSON.stringify para cualquier data JSON y cualquier seq', () => {
    fc.assert(
      fc.property(
        fc.string(),
        fc.jsonValue(),
        fc.nat({ max: Number.MAX_SAFE_INTEGER }),
        (name, data, seq) => {
          const event = { event: name, data } as BusEvent
          expect(new EventFrame(event).encode(seq)).toBe(reference(event, seq))
        },
      ),
      { numRuns: 500 },
    )
  })
})
