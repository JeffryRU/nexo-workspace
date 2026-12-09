import { LIMITS } from '@nexo/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { AgentDocument } from './agent-document.ts'
import { NexoClient } from './client.ts'
import { FakeServer, SID, session, snapshotServer, textBlock } from './test-helpers.ts'

const clients: NexoClient[] = []
afterEach(() => {
  for (const c of clients.splice(0)) c.close()
})
async function connect(server: FakeServer, reconnect = false) {
  const client = new NexoClient({
    transport: server.factory,
    reconnect: reconnect ? { baseMs: 1, maxMs: 2 } : false,
  })
  clients.push(client)
  await client.connect()
  await client.subscribe()
  return client
}
let seq = 0
const ev = (server: FakeServer, event: string, data: unknown) =>
  server.last.pushEvent(event, ++seq, data)

describe('AgentDocument: servidor y red hostiles', () => {
  it('páginas de un solo bloque (limit ignorado) siguen funcionando', async () => {
    seq = 0
    const server = new FakeServer()
    const all = Array.from({ length: 30 }, (_, n) => textBlock(n, `x${n}`))
    snapshotServer(server, () => all, 1)
    const doc = await AgentDocument.open(await connect(server), SID, { pageSize: 5 })
    expect(doc.blocks()).toHaveLength(30)
  })

  it('un nextIndex que no avanza rechaza sin bucle infinito', async () => {
    seq = 0
    const server = new FakeServer()
    server.handler = (req) =>
      req.method === 'agent.snapshot'
        ? { result: { session: session(), blocks: [textBlock(0)], nextIndex: 0 } }
        : undefined
    await expect(AgentDocument.open(await connect(server), SID)).rejects.toThrow(/avanza/)
  })

  it('un servidor que pagina sin fin se corta por maxPages', async () => {
    seq = 0
    const server = new FakeServer()
    let n = 0
    server.handler = (req) =>
      req.method === 'agent.snapshot'
        ? { result: { session: session(), blocks: [], nextIndex: ++n } }
        : undefined
    await expect(AgentDocument.open(await connect(server), SID, { maxPages: 5 })).rejects.toThrow(
      /no termina/,
    )
    expect(n).toBe(5)
  })

  it('bloques desordenados o de otra sesión en el snapshot rechazan', async () => {
    seq = 0
    const server = new FakeServer()
    server.handler = (req) =>
      req.method === 'agent.snapshot'
        ? {
            result: {
              session: session(),
              blocks: [textBlock(2), textBlock(1)],
              nextIndex: null,
            },
          }
        : undefined
    await expect(AgentDocument.open(await connect(server), SID)).rejects.toThrow(/desordenados/)

    const other = new FakeServer()
    other.handler = (req) =>
      req.method === 'agent.snapshot'
        ? {
            result: {
              session: session({ id: 'agent-session-00000077' as never }),
              blocks: [],
              nextIndex: null,
            },
          }
        : undefined
    await expect(AgentDocument.open(await connect(other), SID)).rejects.toThrow(/otra sesión/)
  })

  it('el servidor corta en medio de la paginación: open rechaza y el siguiente resync recupera', async () => {
    seq = 0
    const server = new FakeServer()
    const all = [0, 1, 2, 3].map((n) => textBlock(n, `t${n}`, { complete: true }))
    const reqs = snapshotServer(server, () => all, 2)
    const base = server.handler
    let cut = true
    server.handler = (req, t) => {
      if (req.method === 'agent.snapshot' && cut && reqs.length === 1) {
        reqs.push(req)
        t.drop()
        return 'silent'
      }
      return base(req, t)
    }
    const client = await connect(server, true)
    const opened = AgentDocument.open(client, SID)
    await expect(opened).rejects.toBeDefined()
    cut = false
    // un documento nuevo tras reconectar queda completo
    for (let i = 0; i < 100 && client.state !== 'open'; i++)
      await new Promise((r) => setTimeout(r, 5))
    const doc = await AgentDocument.open(client, SID)
    expect(doc.blocks()).toHaveLength(4)
  })

  it('una ráfaga de huecos de seq en un documento largo no lo relee entero', async () => {
    seq = 0
    const server = new FakeServer()
    const all = Array.from({ length: 500 }, (_, n) =>
      textBlock(n, `x${n}`, { complete: true, turn: n < 495 ? 1 : 2 }),
    )
    const reqs = snapshotServer(server, () => all, 200)
    const doc = await AgentDocument.open(await connect(server), SID)
    reqs.length = 0
    // 50 saltos de seq (como los terminal.output descartados): cada uno es un resync del cliente
    for (let i = 0; i < 50; i++) {
      seq += 3
      ev(server, 'agent.status', { sessionId: SID, status: 'working', updatedAt: i })
    }
    await new Promise((r) => setTimeout(r, 20))
    await doc.settled()
    const froms = reqs.map((r) => (r.params as { fromIndex?: number }).fromIndex)
    expect(froms.length).toBeGreaterThan(0)
    expect(froms.every((from) => from === 495)).toBe(true)
    expect(doc.blocks()).toHaveLength(500)
  })

  it('un hueco de índices anterior al último turno manda sobre todo lo demás', async () => {
    seq = 0
    const server = new FakeServer()
    const all = Array.from({ length: 10 }, (_, n) =>
      textBlock(n, `x${n}`, { complete: true, turn: n < 8 ? 1 : 2 }),
    )
    let served = all.filter((b) => b.index !== 3)
    const reqs = snapshotServer(server, () => served, 50)
    const doc = await AgentDocument.open(await connect(server), SID)
    expect(doc.blocks()).toHaveLength(9)
    served = all
    reqs.length = 0
    seq += 5
    ev(server, 'agent.status', { sessionId: SID, status: 'idle', updatedAt: 1 })
    await new Promise((r) => setTimeout(r, 20))
    await doc.settled()
    expect((reqs[0]?.params as { fromIndex?: number } | undefined)?.fromIndex).toBe(3)
    expect(doc.blocks()).toHaveLength(10)
  })

  it('deltas repetidos, adelantados y de bloque cerrado nunca corrompen el texto', async () => {
    seq = 0
    const server = new FakeServer()
    const truth = [textBlock(0, 'abc', { seq: 3 })]
    const reqs = snapshotServer(server, () => truth, 5)
    const doc = await AgentDocument.open(await connect(server), SID)
    const id = truth[0]?.id
    const d = (s: number, text: string) =>
      ev(server, 'agent.delta', { sessionId: SID, blockId: id, field: 'text', seq: s, text })
    d(3, 'c')
    d(2, 'b')
    d(1, 'a')
    expect(doc.blocks()[0]).toMatchObject({ text: 'abc', seq: 3 })
    expect(reqs).toHaveLength(1)
    d(9, 'zzz') // hueco
    await doc.settled()
    expect(doc.blocks()[0]).toMatchObject({ text: 'abc' })
  })

  it('avalancha de eventos con sincronización en curso no deja el documento a medias', async () => {
    seq = 0
    const server = new FakeServer()
    const truth = [textBlock(0, 'x'.repeat(5), { seq: 5 })]
    snapshotServer(server, () => truth, 5)
    const doc = await AgentDocument.open(await connect(server), SID)
    for (let i = 0; i < 200; i++) {
      ev(server, 'agent.delta', {
        sessionId: SID,
        blockId: truth[0]?.id,
        field: 'text',
        seq: 100 + i,
        text: 'q',
      })
    }
    await doc.settled()
    expect(doc.blocks()[0]).toMatchObject({ text: 'xxxxx', seq: 5 })
    expect(doc.syncing).toBe(false)
  })

  it('después de dispose no emite ni reacciona', async () => {
    seq = 0
    const server = new FakeServer()
    snapshotServer(server, () => [])
    const doc = await AgentDocument.open(await connect(server), SID)
    let n = 0
    doc.subscribe(() => n++)
    doc.dispose()
    ev(server, 'agent.block', { sessionId: SID, block: textBlock(0) })
    expect(n).toBe(0)
    expect(doc.blocks()).toHaveLength(0)
  })

  it('los 10 000 agent.block que admite una sesión, en orden, no piden snapshot y se aplican en tiempo lineal', async () => {
    seq = 0
    const server = new FakeServer()
    const reqs = snapshotServer(server, () => [])
    const doc = await AgentDocument.open(await connect(server), SID)
    reqs.length = 0
    const started = performance.now()
    for (let n = 0; n < LIMITS.maxBlocksPerSession; n++) {
      ev(server, 'agent.block', { sessionId: SID, block: textBlock(n, 'x', { complete: true }) })
    }
    // Recorrer el documento entero en cada bloque (cuadrático) son 5·10⁷ consultas a un Set.
    expect(performance.now() - started).toBeLessThan(5000)
    await doc.settled()
    expect(reqs).toHaveLength(0)
    expect(doc.blocks()).toHaveLength(LIMITS.maxBlocksPerSession)
  })

  it('un hueco se pide desde el primer índice que falta aunque el prefijo llegue desordenado', async () => {
    seq = 0
    const server = new FakeServer()
    let truth: ReturnType<typeof textBlock>[] = []
    const reqs = snapshotServer(server, () => truth, 50)
    const doc = await AgentDocument.open(await connect(server), SID)
    reqs.length = 0
    truth = [0, 1, 2, 3, 4, 5].map((n) => textBlock(n, `t${n}`, { complete: true }))
    for (const n of [0, 1, 2, 4, 5]) {
      ev(server, 'agent.block', { sessionId: SID, block: truth[n] })
    }
    await doc.settled()
    expect(reqs.map((r) => (r.params as { fromIndex: number }).fromIndex)).toEqual([3])
    expect(doc.blocks().map((b) => b.index)).toEqual([0, 1, 2, 3, 4, 5])
    reqs.length = 0
    ev(server, 'agent.block', { sessionId: SID, block: textBlock(6, 'fin', { complete: true }) })
    await doc.settled()
    expect(reqs).toHaveLength(0)
  })

  it('un bloque que cambia de índice libera el viejo y el hueco se detecta', async () => {
    seq = 0
    const server = new FakeServer()
    const truth = [0, 1, 2].map((n) => textBlock(n, `t${n}`, { complete: true }))
    const reqs = snapshotServer(server, () => truth, 50)
    const doc = await AgentDocument.open(await connect(server), SID)
    reqs.length = 0
    // El servidor (hostil) mueve el bloque 1 al índice 7: falta el 1 y el siguiente bloque lo delata.
    ev(server, 'agent.block', { sessionId: SID, block: { ...truth[1], index: 7 } })
    await doc.settled()
    expect(reqs.map((r) => (r.params as { fromIndex: number }).fromIndex)).toEqual([1])
  })

  it('un agent.block que reemplaza el texto descarta el tamaño acumulado por los deltas', async () => {
    seq = 0
    const server = new FakeServer()
    snapshotServer(server, () => [])
    const doc = await AgentDocument.open(await connect(server), SID)
    const big = textBlock(0, 'a'.repeat(LIMITS.maxBlockTextBytes - 10))
    ev(server, 'agent.block', { sessionId: SID, block: big })
    const delta = (s: number, text: string) =>
      ev(server, 'agent.delta', { sessionId: SID, blockId: big.id, field: 'text', seq: s, text })
    delta(1, 'b')
    // El mismo bloque vuelve corto: si siguiera valiendo el tamaño de antes, el delta siguiente se recortaría.
    ev(server, 'agent.block', { sessionId: SID, block: { ...big, text: 'corto', seq: 1 } })
    delta(2, 'x'.repeat(20))
    expect(doc.blocks()[0]).toMatchObject({ text: `corto${'x'.repeat(20)}`, seq: 2 })
    expect(doc.blocks()[0]).not.toHaveProperty('truncated')
  })
})
