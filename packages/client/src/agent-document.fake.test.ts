import type { Block } from '@nexo/contracts'
import { describe, expect, it } from 'vitest'
import {
  AgentDocument,
  type AgentDocumentClient,
  type AgentDocumentEvent,
} from './agent-document.ts'
import { NexoClientError } from './errors.ts'
import { fakeClient, SID, session, textBlock } from './test-helpers.ts'

type Handler = (data: never) => void

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('AgentDocument con un cliente mínimo', () => {
  it('aplica la página aunque el cliente no soporte onResult', async () => {
    const f = fakeClient(() => ({ blocks: [textBlock(0, 'a')], nextIndex: null }))
    const doc = await AgentDocument.open(f.client, SID)
    expect(doc.blocks()).toHaveLength(1)
    expect(doc.block(textBlock(0).id)?.type).toBe('text')
    expect(doc.syncing).toBe(false)
  })

  it('un fallo en la primera sincronización rechaza open', async () => {
    const f = fakeClient(() => ({ blocks: [], nextIndex: null }))
    f.fail(new NexoClientError('NOT_FOUND', 'no existe'))
    await expect(AgentDocument.open(f.client, SID)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('un fallo posterior emite error y el siguiente resync recupera; CLOSED se calla', async () => {
    const f = fakeClient(() => ({ blocks: [textBlock(0, 'a')], nextIndex: null }))
    const doc = await AgentDocument.open(f.client, SID)
    const events: AgentDocumentEvent[] = []
    doc.subscribe((e) => events.push(e))
    f.fail(new Error('red caída'))
    f.emit('resync', {})
    await tick()
    expect(events.some((e) => e.type === 'error')).toBe(true)
    f.emit('resync', {})
    await doc.settled()
    expect(events.filter((e) => e.type === 'synced')).toHaveLength(1)
    const before = events.length
    f.fail(new NexoClientError('CLOSED', 'cerrado'))
    f.emit('resync', {})
    await tick()
    expect(events.slice(before).some((e) => e.type === 'error')).toBe(false)
  })

  it('un oyente que lanza no rompe al resto', async () => {
    const f = fakeClient(() => ({ blocks: [], nextIndex: null }))
    const doc = await AgentDocument.open(f.client, SID)
    let n = 0
    doc.subscribe(() => {
      throw new Error('mal oyente')
    })
    const off = doc.subscribe(() => n++)
    f.emit('agent.status', { sessionId: SID, status: 'working', updatedAt: 3 })
    expect(n).toBe(1)
    off()
    f.emit('agent.status', { sessionId: SID, status: 'idle', updatedAt: 4 })
    expect(n).toBe(1)
  })

  it('eventos de otra sesión, status con motivo y sesión nueva', async () => {
    const f = fakeClient(() => ({ blocks: [], nextIndex: null }))
    const doc = await AgentDocument.open(f.client, SID)
    const events: AgentDocumentEvent[] = []
    doc.subscribe((e) => events.push(e))
    const OTHER = 'agent-session-00000099'
    f.emit('agent.status', { sessionId: OTHER, status: 'working', updatedAt: 1 })
    f.emit('agent.session', { sessionId: OTHER, removed: true })
    f.emit('agent.session', { session: session({ id: OTHER as never }) })
    expect(events).toEqual([])
    f.emit('agent.status', { sessionId: SID, status: 'error', updatedAt: 9, reason: 'se rompió' })
    expect(events[0]).toEqual({ type: 'status', status: 'error', reason: 'se rompió' })
    f.emit('agent.session', { session: session({ title: 'nuevo' }) })
    expect(doc.session?.title).toBe('nuevo')
    expect(doc.removed).toBe(false)
  })

  it('pending devuelve permisos y preguntas sin resolver', async () => {
    const perm = {
      ...textBlock(0),
      type: 'permission',
      tool: 'Bash',
      title: 't',
      options: [{ id: 'a', label: 'A', kind: 'allow-once' }],
      state: 'pending',
    } as unknown as Block
    const f = fakeClient(() => ({
      blocks: [perm, { ...perm, id: 'block-00000001', index: 1, state: 'accepted' } as never],
      nextIndex: null,
    }))
    const doc = await AgentDocument.open(f.client, SID)
    expect(doc.pending().map((b) => b.index)).toEqual([0])
  })

  it('un delta inválido (bloque cerrado) pide el documento desde ese bloque', async () => {
    let truth = [textBlock(0, 'fin', { complete: true, seq: 1 })]
    const f = fakeClient(() => ({ blocks: truth, nextIndex: null }))
    const doc = await AgentDocument.open(f.client, SID)
    f.calls.length = 0
    f.emit('agent.delta', {
      sessionId: SID,
      blockId: truth[0]?.id,
      field: 'text',
      seq: 2,
      text: 'x',
    })
    await doc.settled()
    expect(f.calls).toEqual([0])
    truth = []
  })

  it('una petición durante una sincronización se encadena sin solaparse', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    let first = true
    const handlers: Handler[] = []
    const calls: number[] = []
    const client = {
      async call(_m: string, params: { fromIndex?: number }) {
        calls.push(params.fromIndex ?? 0)
        if (first) {
          first = false
          await gate
        }
        return { session: session(), blocks: [textBlock(2, 'c')], nextIndex: null }
      },
      on: (event: string, handler: Handler) => {
        if (event === 'agent.block') handlers.push(handler)
        return () => {}
      },
    } as unknown as AgentDocumentClient
    const opening = AgentDocument.open(client, SID)
    await tick()
    // un bloque con hueco llega mientras se sincroniza: no dispara otra pasada...
    handlers[0]?.({ sessionId: SID, block: textBlock(5, 'x') } as never)
    release()
    const doc = await opening
    await doc.settled()
    expect(calls).toEqual([0])
    // ...pero resync() pedido a mano durante una sincronización se encadena
    expect(doc.syncing).toBe(false)
    await Promise.all([doc.resync(), doc.resync()])
    expect(calls.length).toBeGreaterThanOrEqual(2)
  })

  it('tras un resync relee desde el primer bloque que aún puede cambiar, no desde el 0', async () => {
    const done = (n: number, turn: number) => textBlock(n, `t${n}`, { complete: true, turn })
    const blocks = [done(0, 1), done(1, 1), done(2, 2), done(3, 2), done(4, 3), done(5, 3)]
    // el bloque 2 es un permiso pendiente del turno 2: lo de antes (turno 1, cerrado) no se vuelve a pedir
    blocks[2] = {
      id: textBlock(2).id,
      index: 2,
      turn: 2,
      seq: 0,
      createdAt: 1,
      type: 'permission',
      tool: 'Bash',
      title: 'ls',
      options: [{ id: 'allow', label: 'Permitir', kind: 'allow-once' }],
      state: 'pending',
    } as Block
    const f = fakeClient((from) => ({
      blocks: blocks.filter((b) => b.index >= from),
      nextIndex: null,
    }))
    await AgentDocument.open(f.client, SID)
    f.calls.length = 0
    f.emit('resync', { reason: 'reconnect' })
    await tick()
    expect(f.calls).toEqual([2])
  })

  it('sin bloques abiertos relee desde el primer bloque del último turno', async () => {
    const blocks = [0, 1, 2, 3].map((n) =>
      textBlock(n, `t${n}`, { complete: true, turn: n < 2 ? 1 : 2 }),
    )
    const f = fakeClient((from) => ({
      blocks: blocks.filter((b) => b.index >= from),
      nextIndex: null,
    }))
    const doc = await AgentDocument.open(f.client, SID)
    f.calls.length = 0
    f.emit('resync', { reason: 'backpressure' })
    await doc.settled()
    expect(f.calls).toEqual([2])
    // resync() a mano sigue siendo completo
    await doc.resync()
    expect(f.calls).toEqual([2, 0])
  })

  it('tras un resync, si el daemon compactó bloques que ya teníamos, relee desde el compactedBelow conocido', async () => {
    const full = (n: number) =>
      textBlock(n, `texto largo ${n}`, { complete: true, turn: n < 4 ? 1 : 2 })
    let blocks = [0, 1, 2, 3, 4, 5].map(full)
    let compactedBelow: number | undefined
    const f = fakeClient((from) => ({
      blocks: blocks.filter((b) => b.index >= from),
      nextIndex: null,
      session: session(compactedBelow === undefined ? {} : { compactedBelow }),
    }))
    const doc = await AgentDocument.open(f.client, SID)
    // Mientras estábamos desconectados, el daemon compactó los cuatro primeros.
    blocks = blocks.map((b) =>
      b.index < 4 && b.type === 'text' ? { ...b, text: 'tex', truncated: true } : b,
    )
    compactedBelow = 4
    f.calls.length = 0
    f.emit('resync', { reason: 'reconnect' })
    await doc.settled()
    expect(f.calls).toEqual([4, 0])
    expect(doc.blocks()).toEqual(blocks)
    // Ya está al día: otro resync no vuelve a releer desde el 0.
    f.calls.length = 0
    f.emit('resync', { reason: 'reconnect' })
    await doc.settled()
    expect(f.calls).toEqual([4])
  })

  it('en vivo, los agent.block de la compactación y el agent.session bastan: no hay relectura', async () => {
    const full = (n: number) =>
      textBlock(n, `texto largo ${n}`, { complete: true, turn: n < 4 ? 1 : 2 })
    let blocks = [0, 1, 2, 3, 4, 5].map(full)
    let compactedBelow: number | undefined
    const f = fakeClient((from) => ({
      blocks: blocks.filter((b) => b.index >= from),
      nextIndex: null,
      session: session(compactedBelow === undefined ? {} : { compactedBelow }),
    }))
    const doc = await AgentDocument.open(f.client, SID)
    blocks = blocks.map((b) =>
      b.index < 4 && b.type === 'text' ? { ...b, text: 'tex', truncated: true } : b,
    )
    compactedBelow = 4
    for (const b of blocks.slice(0, 4)) f.emit('agent.block', { sessionId: SID, block: b })
    f.emit('agent.session', { session: session({ compactedBelow: 4 }) })
    expect(doc.session?.compactedBelow).toBe(4)
    f.calls.length = 0
    f.emit('resync', { reason: 'backpressure' })
    await doc.settled()
    expect(f.calls).toEqual([4])
    expect(
      doc
        .blocks()
        .slice(0, 4)
        .every((b) => b.type === 'text' && b.truncated),
    ).toBe(true)
  })

  it('tras removed no se sincroniza más', async () => {
    const f = fakeClient(() => ({ blocks: [], nextIndex: null }))
    const doc = await AgentDocument.open(f.client, SID)
    f.emit('agent.session', { sessionId: SID, removed: true })
    expect(doc.removed).toBe(true)
    f.calls.length = 0
    f.emit('resync', {})
    await tick()
    expect(f.calls).toEqual([])
  })
})
