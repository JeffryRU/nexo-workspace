import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { type GoToAgent, type GoToGroup, MAX_AGENTS, matches, searchGoTo } from './goto.ts'

const agent = (paneId: string, title: string, workspace = 'tienda', provider = 'Claude') =>
  ({ paneId, title, workspace, provider, attention: 'idle' }) satisfies GoToAgent
const spaces = [
  { id: 'w1', name: 'tienda', agents: 2 },
  { id: 'w2', name: 'página-web', agents: 0 },
]
const agents = [agent('a', 'Migración de pagos'), agent('b', 'Arreglar menú', 'página-web', 'GPT')]

const search = (query: string, over: Partial<Parameters<typeof searchGoTo>[0]> = {}) =>
  searchGoTo({ query, agents, spaces, currentSpaceId: 'w1', boardWords: 'Tablero', ...over })
const kinds = (groups: GoToGroup[]) =>
  groups.map((g) => [
    g.id,
    g.items.map((i) =>
      i.type === 'agent' ? i.agent.paneId : 'space' in i ? `${i.type}:${i.space.id}` : i.type,
    ),
  ])

describe('buscar en «Ir a»', () => {
  it('sin texto: agentes, espacios y las acciones del espacio actual', () => {
    expect(kinds(search(''))).toEqual([
      ['agents', ['a', 'b']],
      ['spaces', ['space:w1', 'space:w2']],
      ['actions', ['new-agent:w1', 'terminal:w1', 'board']],
    ])
  })

  it('encuentra sin tildes ni mayúsculas, por título, espacio o proveedor, y ofrece el historial', () => {
    expect(kinds(search('MIGRACION'))).toEqual([
      ['agents', ['a']],
      ['actions', ['history']],
    ])
    expect(kinds(search('pagina'))).toEqual([
      ['agents', ['b']],
      ['spaces', ['space:w2']],
      ['actions', ['new-agent:w2', 'terminal:w2', 'history']],
    ])
    expect(kinds(search('gpt menu'))[0]).toEqual(['agents', ['b']])
    expect(kinds(search('tablero'))).toEqual([['actions', ['board', 'history']]])
  })

  it('las palabras pueden estar en campos distintos, pero tienen que estar todas', () => {
    expect(matches('pagos tienda', ['Migración de pagos', 'tienda'])).toBe(true)
    expect(matches('pagos blog', ['Migración de pagos', 'tienda'])).toBe(false)
  })

  it('sin espacios ni agentes sigue ofreciendo el tablero', () => {
    expect(kinds(search('', { agents: [], spaces: [], currentSpaceId: undefined }))).toEqual([
      ['actions', ['board']],
    ])
  })
})

describe('buscar en «Ir a» con entradas hostiles', () => {
  it('una lista enorme se recorta', () => {
    const many = Array.from({ length: 5000 }, (_, i) => agent(`p${i}`, `tarea ${i}`))
    expect(search('tarea', { agents: many })[0]?.items).toHaveLength(MAX_AGENTS)
  })

  it('el texto no se interpreta como expresión regular', () => {
    expect(matches('.*', ['nada'])).toBe(false)
    expect(matches('(a+)+$', ['aaaa'])).toBe(false)
    expect(matches('[', ['a[b'])).toBe(true)
  })

  it('propiedad: con cualquier texto no falla, no deja grupos vacíos y el título propio siempre aparece', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 60 }), (text) => {
        const found = search(text, { agents: [agent('x', text)] })
        expect(found.every((g) => g.items.length > 0)).toBe(true)
        expect(kinds(found)[0]).toEqual(['agents', ['x']])
      }),
    )
  })
})
