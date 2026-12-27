import { Attention } from '@nexo/contracts'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { COLUMNS, toColumns } from './columns.ts'

const card = (paneId: string, attention: Attention, space = 'w1', provider?: string) => ({
  paneId,
  attention,
  workspace: { id: space },
  provider,
})

describe('columnas del tablero', () => {
  it('lo que espera y lo que falló van juntos; el resto, a su columna', () => {
    expect(
      toColumns([
        card('a', 'needs-input'),
        card('b', 'error'),
        card('c', 'done'),
        card('d', 'working'),
        card('e', 'idle'),
      ]),
    ).toEqual({ needs: ['a', 'b'], working: ['d'], done: ['c'], idle: ['e'] })
  })

  it('filtra por espacio y por proveedor; un agente sin sesión no es de ningún proveedor', () => {
    const cards = [
      card('a', 'idle', 'w1', 'claude'),
      card('b', 'idle', 'w2', 'claude'),
      card('c', 'idle', 'w1'),
    ]
    expect(toColumns(cards, { workspaceId: 'w1' }).idle).toEqual(['a', 'c'])
    expect(toColumns(cards, { provider: 'claude' }).idle).toEqual(['a', 'b'])
    expect(toColumns(cards, { workspaceId: 'w1', provider: 'claude' }).idle).toEqual(['a'])
    expect(toColumns(cards, { provider: '__proto__' }).idle).toEqual([])
  })

  it('propiedad: sin filtro cada agente está en una columna y solo en una', () => {
    const cards = fc
      .uniqueArray(fc.uuid())
      .chain((ids) =>
        fc.tuple(...ids.map((id) => fc.constantFrom(...Attention.options).map((a) => card(id, a)))),
      )
    fc.assert(
      fc.property(cards, (list) => {
        const out = toColumns(list)
        expect(COLUMNS.flatMap((c) => out[c]).sort()).toEqual(list.map((c) => c.paneId).sort())
      }),
    )
  })
})
