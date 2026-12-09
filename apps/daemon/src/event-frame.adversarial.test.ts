import type { BusEvent } from '@nexo/core'
import { describe, expect, it } from 'vitest'
import { EventFrame } from './event-frame.ts'

const reference = (event: BusEvent, seq: number) =>
  JSON.stringify({ v: 1, event: event.event, seq, data: event.data })

describe('EventFrame (adversarial)', () => {
  it('data sin representación JSON se omite igual que en JSON.stringify', () => {
    for (const data of [undefined, () => 1, Symbol('s')]) {
      const event = { event: 'x', data } as unknown as BusEvent
      expect(new EventFrame(event).encode(7)).toBe(reference(event, 7))
    }
  })

  it('nombres y textos con comillas, barras, controles y sustitutos sueltos', () => {
    const nasty = '"\\\n \u0000𐀀\ud83d'
    const event = { event: nasty, data: { [nasty]: nasty } } as unknown as BusEvent
    expect(new EventFrame(event).encode(1)).toBe(reference(event, 1))
    expect(JSON.parse(new EventFrame(event).encode(1))).toEqual({
      v: 1,
      event: nasty,
      seq: 1,
      data: { [nasty]: nasty },
    })
  })

  it('un trozo de salida de 1 MiB se serializa bien', () => {
    const event = { event: 'terminal.output', data: { data: 'ñ'.repeat(512 * 1024) } }
    expect(new EventFrame(event as BusEvent).encode(9)).toBe(reference(event as BusEvent, 9))
  })
})
