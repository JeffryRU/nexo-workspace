import { LIMITS } from '@nexo/contracts'
import { FakeAgentProvider, FakeClock, FakeHistory } from '@nexo/testkit'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { HistoryService } from './history-service.ts'
import { HistoryError } from './ports/history.ts'

const CHUNK = LIMITS.maxHistoryListChunk

function rig() {
  const clock = new FakeClock(1_000_000)
  const claude = new FakeHistory('claude')
  const codex = new FakeHistory('codex')
  const providers = [
    new FakeAgentProvider('claude', { displayName: 'Claude', history: claude }),
    new FakeAgentProvider('codex', { displayName: 'Codex', history: codex }),
  ]
  return { clock, claude, codex, service: new HistoryService({ providers, clock }) }
}

type Service = ReturnType<typeof rig>['service']

async function walk(service: Service, limit: number, params: { provider?: string } = {}) {
  const seen: string[] = []
  let cursor: string | undefined
  for (let n = 0; n < 1000; n++) {
    const r = await service.list({ limit, ...params, ...(cursor === undefined ? {} : { cursor }) })
    for (const p of r.projects)
      for (const s of p.sessions) seen.push(`${s.provider}|${s.sessionId}`)
    if (r.nextCursor === null) return seen
    cursor = r.nextCursor
  }
  throw new Error('no termina')
}

describe('HistoryService.list sin tope de sesiones', () => {
  it('la primera página solo pide un tramo a cada proveedor aunque haya miles de sesiones', async () => {
    const { claude, codex, service } = rig()
    for (let i = 0; i < 2000; i++) claude.add({ cwd: `/w/${i % 7}`, updatedAt: 10_000 + i })
    for (let i = 0; i < 1000; i++) codex.add({ cwd: `/w/${i % 5}`, updatedAt: 5_000 + i })
    const first = await service.list({ limit: 50 })
    expect(first.projects.flatMap((p) => p.sessions)).toHaveLength(50)
    expect(first.nextCursor).not.toBeNull()
    expect(claude.calls.list).toBe(1)
    expect(codex.calls.list).toBe(1)
  })

  it('recorre las 3000 sesiones sin repetir ni perder, en orden de recencia', async () => {
    const { claude, codex, service } = rig()
    for (let i = 0; i < 2000; i++) claude.add({ cwd: `/w/${i % 7}`, updatedAt: 10_000 + i })
    for (let i = 0; i < 1000; i++) codex.add({ cwd: `/w/${i % 5}`, updatedAt: 5_000 + i * 3 })
    const seen = await walk(service, 100)
    expect(seen).toHaveLength(3000)
    expect(new Set(seen).size).toBe(3000)
    const times = seen.map((k) => {
      const [p, id] = k.split('|') as [string, string]
      return ((p === 'claude' ? claude : codex).sessions.get(id)?.info.updatedAt ?? -1) as number
    })
    expect(times).toEqual([...times].sort((a, b) => b - a))
  })

  it('un proveedor con muy pocas sesiones no se vuelve a consultar al paginar al otro', async () => {
    const { claude, codex, service } = rig()
    codex.add({ updatedAt: 1 })
    for (let i = 0; i < CHUNK * 3; i++) claude.add({ updatedAt: 1000 + i })
    await walk(service, 100)
    expect(codex.calls.list).toBe(1)
    expect(claude.calls.list).toBeGreaterThanOrEqual(3)
  })

  it('la búsqueda por carpeta también pasa por todas las sesiones', async () => {
    const { claude, service } = rig()
    for (let i = 0; i < CHUNK * 2 + 5; i++)
      claude.add({ cwd: i % 50 === 0 ? '/w/rara' : '/w/x', updatedAt: i })
    const r = await service.list({ cwd: '/w/rara', limit: 100 })
    expect(r.projects.flatMap((p) => p.sessions).length).toBe(Math.ceil((CHUNK * 2 + 5) / 50))
    expect(r.nextCursor).toBeNull()
  })

  it('una sesión que desaparece entre páginas no rompe el cursor ni repite otras', async () => {
    const { claude, service } = rig()
    const ids: string[] = []
    for (let i = 0; i < CHUNK + 50; i++) ids.push(claude.add({ updatedAt: 1000 + i }))
    const first = await service.list({ limit: 20 })
    const firstIds = first.projects.flatMap((p) => p.sessions).map((s) => s.sessionId)
    // la última de la página y otra posterior desaparecen
    claude.sessions.delete(firstIds[firstIds.length - 1] as string)
    claude.sessions.delete(ids[10] as string)
    const rest: string[] = []
    let cursor = first.nextCursor
    while (cursor !== null) {
      const r = await service.list({ limit: 20, cursor })
      for (const p of r.projects) for (const s of p.sessions) rest.push(s.sessionId)
      cursor = r.nextCursor
    }
    expect(new Set(rest).size).toBe(rest.length)
    expect(rest.filter((id) => firstIds.includes(id))).toEqual([])
    expect(rest).not.toContain(ids[10])
  })

  it('un cursor más allá del final devuelve una página vacía y sin cursor', async () => {
    const { claude, service } = rig()
    claude.add({ updatedAt: 5 })
    const all = await service.list({ limit: 10 })
    expect(all.nextCursor).toBeNull()
    const r = await service.list({ limit: 10, cursor: 'h2-1-aaa-bbb' })
    expect(r.projects).toEqual([])
    expect(r.nextCursor).toBeNull()
  })

  it('sin sesiones la página es vacía', async () => {
    const { service } = rig()
    const r = await service.list({})
    expect(r.projects).toEqual([])
    expect(r.nextCursor).toBeNull()
  })

  it('si un tramo posterior falla, sirve lo cargado y lo avisa sin romper', async () => {
    const { claude, service } = rig()
    for (let i = 0; i < CHUNK + 30; i++) claude.add({ updatedAt: 1000 + i })
    const first = await service.list({ provider: 'claude', limit: 100 })
    claude.failWith = new HistoryError('UNAVAILABLE', 'se cayó')
    const second = await service.list({
      provider: 'claude',
      limit: 100,
      ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }),
    })
    expect(second.providers[0]).toMatchObject({ status: 'error' })
    expect(second.projects.flatMap((p) => p.sessions).length).toBeGreaterThan(0)
  })

  it('las páginas dan igual que una sola lectura completa (propiedad)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.constantFrom('claude', 'codex'), fc.integer({ min: 0, max: 400 })), {
          maxLength: 700,
        }),
        fc.integer({ min: 1, max: 100 }),
        async (items, limit) => {
          const { claude, codex, service } = rig()
          items.forEach(([provider, updatedAt], n) => {
            ;(provider === 'claude' ? claude : codex).add({ sessionId: `s${n}`, updatedAt })
          })
          const seen = await walk(service, limit)
          expect(new Set(seen).size).toBe(items.length)
          expect(seen).toHaveLength(items.length)
        },
      ),
      { numRuns: 25 },
    )
  })
})

describe('HistoryService.read hacia atrás', () => {
  const messages = Array.from({ length: 30 }, (_, i) => ({
    role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
    text: `mensaje ${i}`,
  }))

  it('la primera página es la última y el cursor lleva a lo anterior, en orden', async () => {
    const { claude, service } = rig()
    const id = claude.add({ messages })
    const last = await service.read({ provider: 'claude', sessionId: id, limit: 12, from: 'end' })
    expect(last.blocks.map((b) => b.index)).toEqual(Array.from({ length: 12 }, (_, i) => 18 + i))
    expect(last.nextCursor).toBe('o18')
    const prev = await service.read({
      provider: 'claude',
      sessionId: id,
      limit: 12,
      from: 'end',
      cursor: 'o18',
    })
    expect(prev.blocks.map((b) => b.index)).toEqual(Array.from({ length: 12 }, (_, i) => 6 + i))
    const first = await service.read({
      provider: 'claude',
      sessionId: id,
      limit: 12,
      from: 'end',
      cursor: prev.nextCursor as string,
    })
    expect(first.blocks.map((b) => b.index)).toEqual([0, 1, 2, 3, 4, 5])
    expect(first.nextCursor).toBeNull()
    expect(claude.calls.read).toBe(1)
  })

  it('una transcripción corta cabe en una página y no tiene cursor', async () => {
    const { claude, service } = rig()
    const id = claude.add({ messages: messages.slice(0, 3) })
    const r = await service.read({ provider: 'claude', sessionId: id, from: 'end' })
    expect(r.blocks).toHaveLength(3)
    expect(r.nextCursor).toBeNull()
  })

  it('una sesión vacía da una página vacía; cursor 0 también', async () => {
    const { claude, service } = rig()
    const id = claude.add({ messages: [] })
    const r = await service.read({ provider: 'claude', sessionId: id, from: 'end' })
    expect(r.blocks).toEqual([])
    expect(r.nextCursor).toBeNull()
    const id2 = claude.add({ messages })
    const z = await service.read({ provider: 'claude', sessionId: id2, from: 'end', cursor: 'o0' })
    expect(z.blocks).toEqual([])
    expect(z.nextCursor).toBeNull()
  })

  it('rechaza un cursor fuera de la transcripción o mal formado', async () => {
    const { claude, service } = rig()
    const id = claude.add({ messages })
    await expect(
      service.read({ provider: 'claude', sessionId: id, from: 'end', cursor: 'o999' }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' })
    await expect(
      service.read({ provider: 'claude', sessionId: id, from: 'end', cursor: 'x1' }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' })
  })

  it('corta por bytes también hacia atrás sin dejar la página vacía', async () => {
    const { claude, service } = rig()
    const big = 'x'.repeat(60 * 1024)
    const id = claude.add({
      messages: [
        { role: 'user', text: big },
        { role: 'assistant', text: big },
        { role: 'user', text: big },
      ],
    })
    const r = await service.read({ provider: 'claude', sessionId: id, from: 'end' })
    expect(r.blocks.length).toBeGreaterThan(0)
    expect(r.blocks.length).toBeLessThan(3)
    expect(r.blocks[r.blocks.length - 1]?.index).toBe(2)
    expect(r.nextCursor).not.toBeNull()
  })

  it('páginas hacia atrás juntas son la transcripción entera (propiedad)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 120 }),
        fc.integer({ min: 1, max: 40 }),
        async (n, limit) => {
          const { claude, service } = rig()
          const id = claude.add({
            messages: Array.from({ length: n }, (_, i) => ({
              role: 'user' as const,
              text: `m${i}`,
            })),
          })
          const got: number[] = []
          let cursor: string | undefined
          for (let g = 0; g < 200; g++) {
            const r = await service.read({
              provider: 'claude',
              sessionId: id,
              limit,
              from: 'end',
              ...(cursor === undefined ? {} : { cursor }),
            })
            got.unshift(...r.blocks.map((b) => b.index))
            if (r.nextCursor === null) break
            cursor = r.nextCursor
          }
          expect(got).toEqual(Array.from({ length: n }, (_, i) => i))
        },
      ),
      { numRuns: 30 },
    )
  })
})
