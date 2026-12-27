import { Attention } from '@nexo/contracts'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { byUrgency, DEMANDING, URGENCY_ORDER, WAITING } from './urgency.ts'

const item = fc.record({ id: fc.nat(), attention: fc.constantFrom(...Attention.options) })

describe('orden de urgencia', () => {
  it('contiene cada estado del contrato una sola vez', () => {
    expect([...URGENCY_ORDER].sort()).toEqual([...Attention.options].sort())
    expect(DEMANDING).toEqual(['needs-input', 'error', 'done'])
    expect(WAITING).toEqual(['needs-input', 'error'])
  })

  it('propiedad: no pierde ni inventa elementos, va de más a menos urgente y conserva el orden entre iguales', () => {
    fc.assert(
      fc.property(fc.array(item), (items) => {
        const out = byUrgency(items)
        expect(out).toHaveLength(items.length)
        const rank = out.map((i) => URGENCY_ORDER.indexOf(i.attention))
        expect(rank).toEqual([...rank].sort((a, b) => a - b))
        for (const a of URGENCY_ORDER) {
          const same = (list: typeof items) => list.filter((i) => i.attention === a)
          expect(same(out)).toEqual(same(items))
        }
      }),
    )
  })
})
